"""Creating, changing, pausing and resuming a report schedule."""

from __future__ import annotations

import copy
import uuid
from collections.abc import Mapping
from contextlib import suppress
from typing import TYPE_CHECKING, Any

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import NotFound, ValidationError

from apps.reporting_analytics.audit import Change
from apps.reporting_analytics.catalog.engine import freeze_config, parse_config
from apps.reporting_analytics.catalog.periods import NoMatchingTerm
from apps.reporting_analytics.exports.services import assert_format_offered
from apps.reporting_analytics.models import (
    ReportSchedule,
    SavedReport,
    ScheduleFrequency,
    SchedulePausedReason,
)
from apps.reporting_analytics.saved_reports.services import lock_own_report, usable_definition
from apps.reporting_analytics.schedules.occurrences import set_next_run
from apps.reporting_analytics.schedules.recipients import checked_recipients, sendable_by_owner
from core.api.exceptions import CodedAPIException, Conflict, DomainRuleViolation
from core.tenancy.locks import AdvisoryLockNamespace, advisory_xact_lock

if TYPE_CHECKING:
    from core.rbac.models import User
    from core.reports.types import ReportDefinition
    from core.tenancy.models import Tenant

#: The key of ``run_at`` a frequency needs beside ``time``.
_DAY_KEYS = {ScheduleFrequency.WEEKLY: "weekday", ScheduleFrequency.MONTHLY: "day"}


class ScheduleLimitReached(CodedAPIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "Your school has as many active report schedules as it may."
    default_code = "schedule_limit_reached"


def _checked_run_at(frequency: str, run_at: Mapping[str, Any]) -> dict[str, Any]:
    needed = _DAY_KEYS.get(ScheduleFrequency(frequency))
    for key in _DAY_KEYS.values():
        if key == needed and run_at.get(key) is None:
            raise ValidationError({"run_at": {key: ["Send this with this frequency."]}})
        if key != needed and run_at.get(key) is not None:
            raise ValidationError({"run_at": {key: ["Do not send this with this frequency."]}})
    checked = {"time": run_at["time"]}
    return checked if needed is None else checked | {needed: run_at[needed]}


def _exportable(
    saved_report: SavedReport, *, user: User, tenant: Tenant, fmt: str
) -> ReportDefinition:
    """The saved report's definition, when its owner may export it now in this format."""
    definition = usable_definition(saved_report.report_key, user=user, tenant=tenant, mode="export")
    assert_format_offered(definition, fmt)
    return definition


def _assert_can_send(saved_report: SavedReport, *, user: User, tenant: Tenant, fmt: str) -> None:
    definition = _exportable(saved_report, user=user, tenant=tenant, fmt=fmt)
    config = parse_config(definition, saved_report.config, user=user, mode="export")
    # Refuses a named period that is too long today. A term can still be added before it runs.
    with suppress(NoMatchingTerm):
        freeze_config(definition, config, on=tenant.local_date(), tenant=tenant)


def _assert_room_for_one(tenant_id: uuid.UUID) -> None:
    """Call it after every row lock, so two callers never wait for each other."""
    advisory_xact_lock(AdvisoryLockNamespace.REPORT_LIMITS, tenant_id)
    active = ReportSchedule.objects.alive().filter(is_active=True).count()
    if active >= settings.REPORT_SCHEDULES_PER_SCHOOL:
        raise ScheduleLimitReached()


@transaction.atomic
def create_schedule(
    *,
    user: User,
    tenant: Tenant,
    saved_report_id: uuid.UUID,
    frequency: str,
    run_at: Mapping[str, Any],
    format: str,
    recipients: Mapping[str, Any],
) -> ReportSchedule:
    """Schedule the user's own saved report, which they may export now."""
    saved_report = lock_own_report(saved_report_id, user=user)
    if saved_report is None:
        message = "Choose one of your own saved reports. Copy a shared one first."
        raise DomainRuleViolation({"saved_report_id": message})
    _assert_can_send(saved_report, user=user, tenant=tenant, fmt=format)
    schedule = ReportSchedule(
        tenant=tenant,
        created_by=user.pk,
        updated_by=user.pk,
        saved_report=saved_report,
        frequency=frequency,
        run_at=_checked_run_at(frequency, run_at),
        format=format,
        recipients=checked_recipients(tenant_id=tenant.pk, **recipients),
    )
    set_next_run(schedule, tenant=tenant, now=timezone.now())
    _assert_room_for_one(tenant.pk)
    schedule.save()
    return schedule


def _locked(schedule: ReportSchedule) -> ReportSchedule:
    """The row as it is now, held: the sweep moves ``next_run_at`` under the same lock."""
    rows = ReportSchedule.objects.alive().select_for_update(no_key=True)
    locked = rows.filter(pk=schedule.pk).first()
    if locked is None:
        raise NotFound()
    return locked


@transaction.atomic
def update_schedule(
    schedule: ReportSchedule, changes: Mapping[str, Any], *, user: User, tenant: Tenant
) -> Change[ReportSchedule]:
    """Change the time, format or people. The next run moves only when the time changes."""
    schedule = _locked(schedule)
    before = copy.copy(schedule)
    fmt = changes.get("format", schedule.format)
    _exportable(schedule.saved_report, user=user, tenant=tenant, fmt=fmt)
    schedule.format = fmt
    if "recipients" in changes:
        schedule.recipients = checked_recipients(
            tenant_id=tenant.pk, stored=schedule.recipients, **changes["recipients"]
        )
    frequency = changes.get("frequency", schedule.frequency)
    # A new frequency sent alone keeps the time, not the old frequency's day.
    run_at = changes.get("run_at")
    if run_at is None:
        kept = {"time", _DAY_KEYS.get(ScheduleFrequency(frequency))}
        run_at = {key: value for key, value in schedule.run_at.items() if key in kept}
    run_at = _checked_run_at(frequency, run_at)
    if (frequency, run_at) != (before.frequency, before.run_at):
        schedule.frequency, schedule.run_at = frequency, run_at
        if schedule.is_active:
            set_next_run(schedule, tenant=tenant, now=timezone.now())
    schedule.updated_by = user.pk
    schedule.save()
    return Change(before, schedule)


def pause(
    schedule: ReportSchedule, *, reason: SchedulePausedReason, actor_id: uuid.UUID | None = None
) -> None:
    """Stop a schedule whose row the caller has locked."""
    schedule.is_active = False
    schedule.paused_reason = reason
    schedule.next_run_at = None
    fields = ["is_active", "paused_reason", "next_run_at", "updated_at"]
    if actor_id is not None:
        schedule.updated_by = actor_id
        fields.append("updated_by")
    schedule.save(update_fields=fields)


@transaction.atomic
def pause_schedule(schedule: ReportSchedule, *, user: User) -> Change[ReportSchedule]:
    schedule = _locked(schedule)
    before = copy.copy(schedule)
    if not schedule.is_active:
        raise Conflict("This schedule is already paused.")
    pause(schedule, reason=SchedulePausedReason.BY_USER, actor_id=user.pk)
    return Change(before, schedule)


@transaction.atomic
def resume_schedule(
    schedule: ReportSchedule, *, user: User, tenant: Tenant
) -> Change[ReportSchedule]:
    """Start again at the next future time, when its owner may still send the report."""
    schedule = _locked(schedule)
    if schedule.is_active:
        raise Conflict("This schedule is not paused.")
    before = copy.copy(schedule)
    _assert_can_send(schedule.saved_report, user=user, tenant=tenant, fmt=schedule.format)
    schedule.is_active = True
    schedule.paused_reason = ""
    schedule.updated_by = user.pk
    set_next_run(schedule, tenant=tenant, now=timezone.now())
    _assert_room_for_one(tenant.pk)
    schedule.save()
    return Change(before, schedule)


@transaction.atomic
def delete_schedule(schedule: ReportSchedule, *, user: User) -> ReportSchedule:
    """The deleted row, otherwise as it was read under the lock.

    Someone else's only when its owner can no longer use it.
    """
    schedule = _locked(schedule)
    if schedule.created_by != user.pk and sendable_by_owner(
        [schedule], tenant_id=schedule.tenant_id
    ):
        raise Conflict("Its owner can still use this schedule. Pause it instead.")
    schedule.deleted_at = timezone.now()
    schedule.updated_by = user.pk
    schedule.save(update_fields=["deleted_at", "updated_by", "updated_at"])
    return schedule
