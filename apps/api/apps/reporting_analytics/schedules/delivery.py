"""Making one recipient's scheduled report and telling them, once.

A worker claims a delivery by adding an attempt, and that number is its claim from then on. The
file is made with no lock held. Whatever ends the delivery changes the row only while it is still
pending at that attempt, so a worker that lost its claim changes nothing and deletes its file.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from celery.exceptions import SoftTimeLimitExceeded
from django.conf import settings
from django.db.models import F
from django.utils import timezone
from kombu.exceptions import OperationalError
from rest_framework.exceptions import PermissionDenied

from apps.reporting_analytics import notifications
from apps.reporting_analytics.catalog.engine import (
    ReportConfig,
    parse_stored_config,
    run_report,
)
from apps.reporting_analytics.deliveries.access import Scopes, export_scopes
from apps.reporting_analytics.exports.services import build_file, file_name
from apps.reporting_analytics.models import (
    ReportDelivery,
    ReportDeliveryStatus,
    ReportResultReason,
    ReportSchedule,
    ReportScheduleRun,
    ScheduleRunStatus,
)
from apps.reporting_analytics.tasks import deliver_report
from apps.reporting_analytics.uploads import REPORT_DELIVERY
from core.api.exceptions import DomainRuleViolation, ModuleDisabled
from core.audit.services import record_system_audit
from core.exports import tabular
from core.files.services import create_ready_file, delete_stored_file
from core.reports.access import assert_can_run
from core.reports.registry import registry
from core.tenancy.context import tenant_atomic

if TYPE_CHECKING:
    from core.files.models import File
    from core.reports.types import ReportDefinition

logger = logging.getLogger(__name__)


class DeliveryStopped(Exception):
    """This recipient gets nothing, and trying again would not change that."""

    def __init__(self, status: ReportDeliveryStatus, reason: ReportResultReason) -> None:
        super().__init__(reason)
        self.status = status
        self.reason = reason


@dataclass(frozen=True)
class MadeFile:
    file: File
    rows: int
    scopes: Scopes


def max_attempts() -> int:
    return len(settings.REPORT_DELIVERY_RETRY_SECONDS) + 1


def send_deliveries(tenant_id: uuid.UUID, delivery_ids: Iterable[uuid.UUID]) -> None:
    """Queue committed deliveries. The next sweep sends one the broker refuses or that expires."""
    for delivery_id in delivery_ids:
        try:
            deliver_report.apply_async(
                kwargs={"tenant_id": str(tenant_id), "delivery_id": str(delivery_id)},
                expires=settings.REPORT_SWEEP_MESSAGE_EXPIRES_SECONDS,
            )
        except OperationalError:
            logger.exception("Could not queue the report deliveries of tenant %s", tenant_id)
            return


def close_run(run_id: uuid.UUID) -> None:
    """Close a running run that has nothing pending. Call it in a transaction.

    The lock comes before the count: of two last deliveries that end together, the second counts
    only once the first has committed, so exactly one of them closes the run.
    """
    run = (
        ReportScheduleRun.objects.select_for_update(of=("self",), no_key=True)
        .select_related("schedule__saved_report")
        .get(pk=run_id)
    )
    if run.status != ScheduleRunStatus.RUNNING:
        return
    results = set(
        ReportDelivery.objects.alive().filter(run_id=run_id).values_list("status", flat=True)
    )
    if ReportDeliveryStatus.PENDING in results:
        return
    if ReportDeliveryStatus.FAILED in results:
        run.status, run.reason = ScheduleRunStatus.FAILED, ReportResultReason.DELIVERY_FAILED
    elif results == {ReportDeliveryStatus.SKIPPED}:
        run.status, run.reason = ScheduleRunStatus.SKIPPED, ReportResultReason.NOBODY_RECEIVED
    else:
        run.status, run.reason = ScheduleRunStatus.SUCCEEDED, ""
    run.save(update_fields=["status", "reason", "updated_at"])
    # Not when a later run has started since.
    ReportSchedule.objects.filter(pk=run.schedule_id, last_run_at=run.scheduled_for).update(
        last_run_status=run.status, updated_at=timezone.now()
    )
    if run.status == ScheduleRunStatus.FAILED:
        notifications.notify_run_failed(run)


def finish_delivery(
    delivery: ReportDelivery,
    *,
    status: ReportDeliveryStatus,
    reason: ReportResultReason | None = None,
    made: MadeFile | None = None,
) -> bool:
    """End a delivery at the attempt ``delivery`` was read with, and its run when it is the last.

    Call it in a transaction. False, and nothing changed, when the delivery has ended or another
    worker has claimed it since.
    """
    now = timezone.now()
    changes: dict[str, Any] = {"status": status, "reason": reason or "", "updated_at": now}
    if status == ReportDeliveryStatus.DELIVERED:
        changes["delivered_at"] = now
    if made is not None:
        changes["file"] = made.file
        changes["config"] = delivery.config | {"rows": made.rows}
        changes["scopes"] = made.scopes
    # One conditional update both checks the claim and holds the row until this commits.
    ended = ReportDelivery.objects.filter(
        pk=delivery.pk, status=ReportDeliveryStatus.PENDING, attempts=delivery.attempts
    ).update(**changes)
    if not ended:
        return False
    close_run(delivery.run_id)
    return True


def _claim(*, tenant_id: uuid.UUID, delivery_id: uuid.UUID) -> ReportDelivery | None:
    now = timezone.now()
    held_until = now + datetime.timedelta(seconds=settings.REPORT_DELIVERY_CLAIM_SECONDS)
    with tenant_atomic(tenant_id):
        claimed = (
            ReportDelivery.objects.alive()
            .filter(
                pk=delivery_id,
                status=ReportDeliveryStatus.PENDING,
                next_attempt_at__lte=now,
                attempts__lt=max_attempts(),
            )
            .update(attempts=F("attempts") + 1, next_attempt_at=held_until, updated_at=now)
        )
        if not claimed:
            return None
        return ReportDelivery.objects.select_related(
            "tenant", "user", "run__schedule__saved_report"
        ).get(pk=delivery_id)


def _access(delivery: ReportDelivery) -> tuple[ReportDefinition, ReportConfig | None]:
    """The report, and its configuration for a file when the recipient may export it.

    None in its place for someone who may only see the report on screen. Raises
    `DeliveryStopped` for someone who may not see it at all.
    """
    if not delivery.tenant.is_operational:
        raise DeliveryStopped(ReportDeliveryStatus.SKIPPED, ReportResultReason.SCHOOL_SUSPENDED)
    if delivery.run.schedule.deleted_at is not None:
        raise DeliveryStopped(ReportDeliveryStatus.SKIPPED, ReportResultReason.SCHEDULE_DELETED)
    try:
        definition = registry.get(delivery.report_key)
    except LookupError:
        raise DeliveryStopped(
            ReportDeliveryStatus.FAILED, ReportResultReason.REPORT_UNAVAILABLE
        ) from None
    user, tenant_id = delivery.user, delivery.tenant_id
    try:
        assert_can_run(user=user, tenant_id=tenant_id, definition=definition, mode="view")
        parse_stored_config(definition, delivery.config, user=user, mode="view")
    except PermissionDenied:
        raise DeliveryStopped(ReportDeliveryStatus.SKIPPED, ReportResultReason.NO_ACCESS) from None
    except ModuleDisabled:
        raise DeliveryStopped(ReportDeliveryStatus.SKIPPED, ReportResultReason.MODULE_OFF) from None
    except DomainRuleViolation:
        raise DeliveryStopped(
            ReportDeliveryStatus.SKIPPED, ReportResultReason.FILTER_OUT_OF_REACH
        ) from None
    try:
        assert_can_run(user=user, tenant_id=tenant_id, definition=definition, mode="export")
        config = parse_stored_config(definition, delivery.config, user=user, mode="export")
        return definition, config
    except PermissionDenied, DomainRuleViolation:
        return definition, None


def _make_file(delivery: ReportDelivery) -> MadeFile | None:
    """The recipient's own file, stored but not attached; None when they may only view."""
    with tenant_atomic(delivery.tenant_id):
        definition, config = _access(delivery)
        if config is None:
            return None
        scopes = export_scopes(delivery.user, definition)
        try:
            run = run_report(
                definition=definition,
                user=delivery.user,
                tenant=delivery.tenant,
                config=config,
                # Not read: the delivery's period is already dates.
                on=delivery.run.local_date,
                mode="export",
                limit=None,
            )
        except DomainRuleViolation:
            raise DeliveryStopped(
                ReportDeliveryStatus.FAILED, ReportResultReason.FILTERS_INVALID
            ) from None
    try:
        data, mime_type, extension = build_file(
            run, definition=definition, fmt=delivery.config["format"]
        )
    except tabular.ReportTooLargeForFormat:
        raise DeliveryStopped(
            ReportDeliveryStatus.FAILED, ReportResultReason.PDF_TOO_LARGE
        ) from None
    file = create_ready_file(
        tenant_id=delivery.tenant_id,
        purpose=REPORT_DELIVERY.key,
        original_name=file_name(run, definition=definition, extension=extension),
        mime_type=mime_type,
        data=data,
        actor_id=delivery.user_id,
    )
    return MadeFile(file=file, rows=len(run.rows), scopes=scopes)


def audit_details(delivery: ReportDelivery) -> dict[str, object]:
    """What an audit row says about a delivered file."""
    return {"report": delivery.report_key, **delivery.config}


def _complete(delivery: ReportDelivery, made: MadeFile | None) -> bool:
    """Attach the file and tell the recipient, together. False when the claim was lost."""
    with tenant_atomic(delivery.tenant_id):
        if not finish_delivery(delivery, status=ReportDeliveryStatus.DELIVERED, made=made):
            return False
        notifications.notify_delivered(delivery)
        if made is not None:
            record_system_audit(
                delivery.tenant_id,
                "export_succeeded",
                delivery,
                context=audit_details(delivery) | {"rows": made.rows, "file_id": str(made.file.pk)},
                actor_id=delivery.user_id,
            )
    return True


def _discard(made: MadeFile) -> None:
    """Delete a file its worker could not attach. One that cannot be deleted now is pruned later."""
    file = made.file
    try:
        with tenant_atomic(file.tenant_id):
            # An error can follow the commit: the file is then the recipient's.
            if ReportDelivery.objects.filter(file=file).exists():
                return
        delete_stored_file(tenant_id=file.tenant_id, file_id=file.pk, storage_key=file.storage_key)
    except Exception as exc:
        logger.exception(
            "Could not delete report file %s: %s", file.pk, type(exc).__name__, exc_info=False
        )


def _stop(
    delivery: ReportDelivery, status: ReportDeliveryStatus, reason: ReportResultReason
) -> None:
    with tenant_atomic(delivery.tenant_id):
        finish_delivery(delivery, status=status, reason=reason)


def _try_later(delivery: ReportDelivery, reason: ReportResultReason) -> None:
    """Let the sweep send it again after the wait, or fail it when no attempt is left."""
    if delivery.attempts >= max_attempts():
        _stop(delivery, ReportDeliveryStatus.FAILED, reason)
        return
    wait = settings.REPORT_DELIVERY_RETRY_SECONDS[delivery.attempts - 1]
    now = timezone.now()
    with tenant_atomic(delivery.tenant_id):
        ReportDelivery.objects.filter(
            pk=delivery.pk, status=ReportDeliveryStatus.PENDING, attempts=delivery.attempts
        ).update(next_attempt_at=now + datetime.timedelta(seconds=wait), updated_at=now)


def deliver(*, tenant_id: uuid.UUID, delivery_id: uuid.UUID) -> None:
    """Make the recipient's file, attach it and tell them, unless another worker has it."""
    delivery = _claim(tenant_id=tenant_id, delivery_id=delivery_id)
    if delivery is None:
        return
    made: MadeFile | None = None
    try:
        made = _make_file(delivery)
        completed = _complete(delivery, made)
    except DeliveryStopped as stopped:
        _stop(delivery, stopped.status, stopped.reason)
        return
    except Exception as exc:
        # No message or traceback: a database error can quote the row's values.
        logger.exception(
            "report delivery %s failed: %s", delivery_id, type(exc).__name__, exc_info=False
        )
        if made is not None:
            _discard(made)
        timed_out = isinstance(exc, SoftTimeLimitExceeded)
        reason = ReportResultReason.TIMED_OUT if timed_out else ReportResultReason.ERROR
        _try_later(delivery, reason)
        return
    if made is not None and not completed:
        _discard(made)
