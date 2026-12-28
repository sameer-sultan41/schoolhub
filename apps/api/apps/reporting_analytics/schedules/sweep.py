"""The 15-minute sweep of one school: start what is due, and finish what was left unfinished.

Every schedule, run and delivery is handled in a transaction of its own, so one that fails does
not stop the others. A schedule whose row is locked at that moment, by a change to it or by another
sweep, is passed over and waits for the next sweep.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from typing import Any
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db import transaction
from django.db.models import Exists, OuterRef, Q, QuerySet
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from apps.reporting_analytics import notifications
from apps.reporting_analytics.catalog.engine import freeze_config, parse_stored_config
from apps.reporting_analytics.catalog.periods import NoMatchingTerm
from apps.reporting_analytics.features import FEATURE
from apps.reporting_analytics.models import (
    ReportDelivery,
    ReportDeliveryStatus,
    ReportResultReason,
    ReportSchedule,
    ReportScheduleRun,
    ScheduleFrequency,
    SchedulePausedReason,
    ScheduleRunStatus,
)
from apps.reporting_analytics.schedules.delivery import (
    close_run,
    finish_delivery,
    max_attempts,
    send_deliveries,
)
from apps.reporting_analytics.schedules.occurrences import (
    local_date,
    next_occurrence,
    set_next_run,
)
from apps.reporting_analytics.schedules.recipients import resolve_recipients, schedule_owner
from apps.reporting_analytics.schedules.services import pause
from core.api.exceptions import DomainRuleViolation, ModuleDisabled
from core.audit.services import record_system_audit
from core.rbac.models import User
from core.reports.access import assert_can_run
from core.reports.registry import registry
from core.tenancy.context import tenant_atomic
from core.tenancy.features import is_feature_enabled
from core.tenancy.models import Tenant

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class _Plan:
    """How a due run starts. Only a running one has ``users``, whose files ``config`` describes."""

    status: ScheduleRunStatus
    reason: ReportResultReason | None = None
    config: dict[str, Any] | None = None
    users: tuple[User, ...] = ()


def _plan(
    schedule: ReportSchedule, *, owner: User | None, tenant: Tenant, on: datetime.date
) -> _Plan:
    """What to do on the due date ``on``. Raises `PermissionDenied` when the owner may not send."""
    if owner is None:
        raise PermissionDenied()
    report = schedule.saved_report
    try:
        definition = registry.get(report.report_key)
    except LookupError:
        return _Plan(ScheduleRunStatus.FAILED, ReportResultReason.REPORT_UNAVAILABLE)
    try:
        assert_can_run(user=owner, tenant_id=tenant.pk, definition=definition, mode="export")
        config = parse_stored_config(definition, report.config, user=owner, mode="export")
        frozen = freeze_config(definition, config, on=on, tenant=tenant)
    except ModuleDisabled:
        return _Plan(ScheduleRunStatus.SKIPPED, ReportResultReason.MODULE_OFF)
    except NoMatchingTerm:
        return _Plan(ScheduleRunStatus.FAILED, ReportResultReason.NO_MATCHING_TERM)
    except DomainRuleViolation:
        return _Plan(ScheduleRunStatus.FAILED, ReportResultReason.FILTERS_INVALID)
    users = resolve_recipients(schedule)
    if not users:
        return _Plan(ScheduleRunStatus.SKIPPED, ReportResultReason.NO_RECIPIENTS)
    if len(users) > settings.REPORT_SCHEDULE_RECIPIENTS:
        return _Plan(ScheduleRunStatus.FAILED, ReportResultReason.TOO_MANY_RECIPIENTS)
    return _Plan(
        ScheduleRunStatus.RUNNING,
        config={"format": schedule.format, **frozen},
        users=tuple(users),
    )


def _latest_due(
    schedule: ReportSchedule, first: datetime.datetime, *, now: datetime.datetime, zone: ZoneInfo
) -> datetime.datetime:
    """The last of the schedule's times from ``first`` to ``now``: after an outage, only it runs."""
    due = first
    while (later := next_occurrence(schedule, after=due, zone=zone)) is not None and later <= now:
        due = later
    return due


def _pause_for(schedule: ReportSchedule, owner: User | None) -> None:
    inactive = owner is None or not owner.is_active or owner.deleted_at is not None
    pause(
        schedule,
        reason=(
            SchedulePausedReason.OWNER_INACTIVE
            if inactive
            else SchedulePausedReason.OWNER_LOST_ACCESS
        ),
    )
    record_system_audit(
        schedule.tenant_id, "pause", schedule, context={"paused_reason": schedule.paused_reason}
    )
    notifications.notify_paused(schedule)


def _start_run(
    schedule: ReportSchedule, plan: _Plan, *, due: datetime.datetime, on: datetime.date
) -> None:
    """Record the run and its deliveries, unless the date already has a run."""
    run = ReportScheduleRun(
        tenant_id=schedule.tenant_id,
        schedule=schedule,
        scheduled_for=due,
        local_date=on,
        status=plan.status,
        reason=plan.reason or "",
    )
    ReportScheduleRun.objects.bulk_create([run], ignore_conflicts=True)
    if not ReportScheduleRun.objects.filter(pk=run.pk).exists():
        return
    schedule.last_run_at = due
    schedule.last_run_status = run.status
    if run.status == ScheduleRunStatus.FAILED:
        notifications.notify_run_failed(run)
    now = timezone.now()
    deliveries = ReportDelivery.objects.bulk_create(
        [
            ReportDelivery(
                tenant_id=schedule.tenant_id,
                run=run,
                user=user,
                report_key=schedule.saved_report.report_key,
                config=plan.config,
                next_attempt_at=now,
            )
            for user in plan.users
        ]
    )
    ids = [delivery.pk for delivery in deliveries]
    transaction.on_commit(lambda: send_deliveries(schedule.tenant_id, ids))


def _lock_due(
    schedule_id: uuid.UUID, *, now: datetime.datetime
) -> tuple[ReportSchedule, datetime.datetime, datetime.date] | None:
    """The schedule, its latest due time and that time's date. None when it is held or not due."""
    schedule = (
        ReportSchedule.objects.alive()
        .select_related("saved_report")
        .select_for_update(of=("self",), skip_locked=True, no_key=True)
        .filter(pk=schedule_id, is_active=True, next_run_at__lte=now)
        .first()
    )
    if schedule is None or schedule.next_run_at is None:
        return None
    # The zone the due time was worked out in, which the school may have changed since.
    zone = ZoneInfo(schedule.timezone)
    due = _latest_due(schedule, schedule.next_run_at, now=now, zone=zone)
    return schedule, due, local_date(due, zone)


def _run_and_move_on(
    schedule: ReportSchedule,
    plan: _Plan,
    *,
    due: datetime.datetime,
    on: datetime.date,
    tenant: Tenant,
    now: datetime.datetime,
) -> None:
    _start_run(schedule, plan, due=due, on=on)
    # Also when the date already had a run, or the schedule would stay due for ever.
    set_next_run(schedule, tenant=tenant, now=now)
    schedule.save(
        update_fields=["timezone", "next_run_at", "last_run_at", "last_run_status", "updated_at"]
    )


def run_due_schedule(schedule_id: uuid.UUID, *, tenant: Tenant) -> None:
    """Start the run of a schedule's latest due time and move the schedule on, or pause it.

    Call it in a transaction.
    """
    now = timezone.now()
    found = _lock_due(schedule_id, now=now)
    if found is None:
        return
    schedule, due, on = found
    owner = schedule_owner(schedule)
    try:
        plan = _plan(schedule, owner=owner, tenant=tenant, on=on)
    except PermissionDenied:
        _pause_for(schedule, owner)
        return
    _run_and_move_on(schedule, plan, due=due, on=on, tenant=tenant, now=now)


def fail_due_schedule(schedule_id: uuid.UUID, *, tenant: Tenant) -> None:
    """Record a failed run for a due time `run_due_schedule` broke on, and move the schedule on.

    Call it in a new transaction. Left due, the schedule would break again at every sweep and its
    owner would never hear of it.
    """
    now = timezone.now()
    found = _lock_due(schedule_id, now=now)
    if found is None:
        return
    schedule, due, on = found
    plan = _Plan(ScheduleRunStatus.FAILED, ReportResultReason.ERROR)
    _run_and_move_on(schedule, plan, due=due, on=on, tenant=tenant, now=now)


def reschedule(schedule_id: uuid.UUID, *, tenant: Tenant) -> None:
    """Work the next run out again, for a new timezone or a changed term. Not one that is due."""
    now = timezone.now()
    schedule = (
        ReportSchedule.objects.alive()
        .select_for_update(skip_locked=True, no_key=True)
        .filter(_not_due(now), pk=schedule_id, is_active=True)
        .first()
    )
    if schedule is None:
        return
    before = (schedule.timezone, schedule.next_run_at)
    set_next_run(schedule, tenant=tenant, now=now)
    if (schedule.timezone, schedule.next_run_at) != before:
        schedule.save(update_fields=["timezone", "next_run_at", "updated_at"])


def _not_due(now: datetime.datetime) -> Q:
    return Q(next_run_at__isnull=True) | Q(next_run_at__gt=now)


def _attempt[T](tenant_id: uuid.UUID, item: T, step: Callable[[T], object]) -> bool:
    """Run ``step`` in its own transaction. False, and rolled back, when it raised."""
    try:
        with tenant_atomic(tenant_id):
            step(item)
    except Exception as exc:
        # No message or traceback: a database error can quote the row's values.
        logger.exception(
            "report schedule sweep failed for %s of tenant %s: %s",
            getattr(item, "pk", item),
            tenant_id,
            type(exc).__name__,
            exc_info=False,
        )
        return False
    return True


def _each[T](
    tenant_id: uuid.UUID,
    items: Iterable[T],
    step: Callable[[T], object],
    *,
    on_error: Callable[[T], object] | None = None,
) -> int:
    """Run ``step`` for each item, and ``on_error`` for one it failed on; how many succeeded."""
    done = 0
    for item in items:
        if _attempt(tenant_id, item, step):
            done += 1
        elif on_error is not None:
            _attempt(tenant_id, item, on_error)
    return done


def _waiting(now: datetime.datetime) -> QuerySet[ReportDelivery]:
    """The pending deliveries no worker holds."""
    return ReportDelivery.objects.alive().filter(
        status=ReportDeliveryStatus.PENDING, next_attempt_at__lte=now
    )


def _give_up_late_deliveries(tenant_id: uuid.UUID) -> int:
    """Skip what is still waiting too long after its run was due.

    It would arrive beside, or after, a newer copy. One a worker holds is left to that worker.
    """
    now = timezone.now()
    oldest = now - datetime.timedelta(seconds=settings.REPORT_DELIVERY_MAX_AGE_SECONDS)
    with tenant_atomic(tenant_id):
        late = list(_waiting(now).filter(run__scheduled_for__lt=oldest))
    return _each(
        tenant_id,
        late,
        lambda delivery: finish_delivery(
            delivery, status=ReportDeliveryStatus.SKIPPED, reason=ReportResultReason.TOO_LATE
        ),
    )


def sweep_school(tenant_id: uuid.UUID) -> int:
    """One school's sweep; how many runs, deliveries and schedules it handled.

    While the school is suspended or has reporting off, nothing is started or sent. What was
    already waiting is only given up once it is late, so it does not arrive long after.
    """
    given_up = _give_up_late_deliveries(tenant_id)
    now = timezone.now()
    with tenant_atomic(tenant_id):
        tenant = Tenant.objects.get(pk=tenant_id)
        if not tenant.is_operational or not is_feature_enabled(FEATURE, tenant_id=tenant_id):
            return given_up
        waiting = _waiting(now)
        used_up = list(waiting.filter(attempts__gte=max_attempts()))
        to_send = list(
            waiting.filter(attempts__lt=max_attempts())
            .order_by("next_attempt_at", "pk")
            .values_list("pk", flat=True)
        )
        pending = ReportDelivery.objects.alive().filter(
            run_id=OuterRef("pk"), status=ReportDeliveryStatus.PENDING
        )
        unclosed = list(
            ReportScheduleRun.objects.alive()
            .filter(~Exists(pending), status=ScheduleRunStatus.RUNNING)
            .values_list("pk", flat=True)
        )
        active = ReportSchedule.objects.alive().filter(is_active=True)
        due = list(
            active.filter(next_run_at__lte=now)
            .order_by("next_run_at", "pk")
            .values_list("pk", flat=True)
        )
        moved = list(
            active.filter(
                _not_due(now),
                ~Q(timezone=tenant.timezone) | Q(frequency=ScheduleFrequency.TERM_END),
            ).values_list("pk", flat=True)
        )

    # Before the due schedules, whose own deliveries are queued as they commit.
    send_deliveries(tenant_id, to_send)
    return (
        given_up
        + len(to_send)
        + _each(
            tenant_id,
            used_up,
            lambda delivery: finish_delivery(
                delivery,
                status=ReportDeliveryStatus.FAILED,
                reason=ReportResultReason.WORKER_LOST,
            ),
        )
        + _each(tenant_id, unclosed, close_run)
        + _each(
            tenant_id,
            due,
            lambda pk: run_due_schedule(pk, tenant=tenant),
            on_error=lambda pk: fail_due_schedule(pk, tenant=tenant),
        )
        + _each(tenant_id, moved, lambda pk: reschedule(pk, tenant=tenant))
    )
