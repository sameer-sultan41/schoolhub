"""Celery tasks for the transport module."""

from __future__ import annotations

import datetime
import logging
import uuid

from celery import shared_task

from core.api.exceptions import DomainRuleViolation
from core.exports import tabular
from core.exports.scope import MISSING_SCOPE_PERMISSION, job_scope_permission
from core.files.services import create_ready_file
from core.jobs.services import (
    claim_queued_job,
    mark_failed,
    mark_succeeded,
    update_progress_if_due,
)
from core.rbac.models import User
from core.tenancy.context import tenant_atomic
from core.tenancy.maintenance import for_each_tenant, operational_tenant_ids
from core.tenancy.tasks import TenantAwareTask

logger = logging.getLogger(__name__)

REPORT_FAILED = "The report could not be built. Try again, or choose a shorter period."
BILLING_FAILED = (
    "Billing stopped because of an unexpected error. Students billed before it stay billed: "
    "run it again for the rest."
)


@shared_task(base=TenantAwareTask)
def send_ride_confirmations(*, tenant_id: str, assignment_ids: list[str]) -> None:
    """`transport.assignment-confirmed`, queued on commit once rides are active."""
    from apps.transport.notifications import notify_confirmed

    notify_confirmed(
        tenant_id=uuid.UUID(tenant_id), assignment_ids=[uuid.UUID(pk) for pk in assignment_ids]
    )


@shared_task(base=TenantAwareTask)
def send_route_change_notices(*, tenant_id: str, route_id: str) -> None:
    """`transport.route-changed`, queued by each change; does nothing if a later one moved it."""
    from apps.transport.notifications import announce_route_change

    with tenant_atomic(uuid.UUID(tenant_id)):
        announce_route_change(uuid.UUID(route_id))


@shared_task(base=TenantAwareTask)
def send_delay_notices(
    *,
    tenant_id: str,
    route_id: str,
    report_id: str,
    on: str,
    shift: str,
    minutes: int,
    reason: str,
) -> None:
    """`transport.trip-alert` for one reported delay."""
    from apps.transport.models import TripShift
    from apps.transport.notifications import notify_delay
    from apps.transport.routes.delays import DelayReason

    notify_delay(
        tenant_id=uuid.UUID(tenant_id),
        route_id=uuid.UUID(route_id),
        report_id=uuid.UUID(report_id),
        on=datetime.date.fromisoformat(on),
        shift=TripShift(shift).label.lower(),
        minutes=minutes,
        reason=DelayReason(reason).label,
    )


@shared_task
def transport_daily_notices() -> dict[str, int]:
    """Hourly: route changes whose task was lost, then the staff notices where it is daytime."""
    from apps.transport.reminders import send_due_notices

    return for_each_tenant(
        send_due_notices, job="transport-daily-notices", tenant_ids=operational_tenant_ids()
    )


@shared_task(base=TenantAwareTask)
def export_transport_report_task(*, tenant_id: str, job_id: str, actor_id: str) -> None:
    """One report as a file, built again under the requester's scope for the key on the job."""
    from apps.transport.reports import builders
    from apps.transport.uploads import REPORT_EXPORT

    tenant = uuid.UUID(tenant_id)
    job = claim_queued_job(tenant_id=tenant, job_id=job_id)
    if job is None:
        return
    permission = job_scope_permission(job.payload)
    if permission is None:
        mark_failed(job=job, error=MISSING_SCOPE_PERMISSION)
        return
    try:
        kind, fmt = job.payload["kind"], job.payload["format"]
        with tenant_atomic(tenant):
            rows = builders.build_rows(
                kind,
                filters=builders.ReportFilters.from_payload(job.payload["filters"]),
                user=User.objects.get(pk=job.payload["requested_by"]),
                permission=permission,
            )
            data, mime_type, extension = tabular.render(rows, fmt=fmt, title=builders.TITLES[kind])
            file = create_ready_file(
                tenant_id=tenant,
                purpose=REPORT_EXPORT.key,
                original_name=f"transport-{kind}.{extension}",
                mime_type=mime_type,
                data=data,
                actor_id=uuid.UUID(actor_id),
            )
        mark_succeeded(
            job=job, result={"result_file_id": str(file.pk), "rows": len(rows), "format": fmt}
        )
    except tabular.ReportTooLargeForFormat as exc:
        mark_failed(job=job, error=str(exc))
    except Exception:
        logger.exception("transport report job %s failed for tenant %s", job_id, tenant_id)
        mark_failed(job=job, error=REPORT_FAILED)


@shared_task(base=TenantAwareTask)
def bill_riders_task(*, tenant_id: str, job_id: str, actor_id: str) -> None:
    """Bill now for one month's riders, chosen again here from what the requester reaches."""
    from apps.transport.reports.bill_riders import bill_riders, refusal_text

    tenant = uuid.UUID(tenant_id)
    job = claim_queued_job(tenant_id=tenant, job_id=job_id)
    if job is None:
        return
    written = 0

    def on_rider(done: int, total: int) -> None:
        nonlocal written
        written = update_progress_if_due(job=job, done=done, total=total, last_written=written)

    try:
        campus = job.payload["campus_id"]
        operator = job.payload["impersonated_by"]
        with tenant_atomic(tenant):
            user = User.objects.get(pk=actor_id)
        result = bill_riders(
            tenant_id=tenant,
            user=user,
            actor_id=user.pk,
            month=datetime.date.fromisoformat(job.payload["month"]),
            campus_id=uuid.UUID(campus) if campus else None,
            impersonated_by=uuid.UUID(operator) if operator else None,
            on_rider=on_rider,
        )
        mark_succeeded(job=job, result=dict(result))
    except DomainRuleViolation as refusal:
        # The settings changed after the request was accepted.
        mark_failed(job=job, error=refusal_text(refusal))
    except Exception:
        logger.exception("bulk Bill now job %s failed for tenant %s", job_id, tenant_id)
        mark_failed(job=job, error=BILLING_FAILED)
