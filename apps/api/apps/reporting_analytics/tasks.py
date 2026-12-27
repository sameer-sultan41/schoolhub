"""Celery tasks of the reporting module.

`TenantAwareTask` binds only the Python-side tenant, so every database step opens
`tenant_atomic` (tenancy.md §8).
"""

from __future__ import annotations

import logging
from uuid import UUID

from celery import shared_task
from celery.exceptions import SoftTimeLimitExceeded
from django.conf import settings

from core.audit.services import record_system_audit
from core.jobs.services import claim_queued_job, mark_failed, mark_succeeded
from core.tenancy.maintenance import for_each_tenant
from core.tenancy.tasks import TenantAwareTask

logger = logging.getLogger(__name__)

EXPORT_FAILED = "The report could not be exported. Try again."
EXPORT_TIMED_OUT = "The export took too long. Choose a shorter period or more filters."
# Seconds between the soft limit, which records the failure, and the hard one, which kills.
_SOFT_LIMIT_MARGIN = 60


@shared_task(
    base=TenantAwareTask,
    bind=True,
    time_limit=settings.REPORT_EXPORT_TIME_LIMIT_SECONDS,
    soft_time_limit=max(settings.REPORT_EXPORT_TIME_LIMIT_SECONDS - _SOFT_LIMIT_MARGIN, 1),
)
def export_report_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """Make the job's file, as the person who asked is allowed to now (`exports.services`).

    A second delivery finds the job claimed and does nothing.
    """
    # `exports.services` imports this module to queue the task.
    from apps.reporting_analytics.exports.services import ExportRefused, audit_details, run_export

    job = claim_queued_job(tenant_id=UUID(tenant_id), job_id=job_id)
    if job is None:
        return
    try:
        result = run_export(job, actor_id=UUID(actor_id))
    except ExportRefused as refusal:
        mark_failed(job=job, error=refusal.message)
        return
    except SoftTimeLimitExceeded:
        mark_failed(job=job, error=EXPORT_TIMED_OUT)
        return
    except Exception as exc:
        # No message or traceback: a database error can quote the row's values.
        logger.exception(
            "report export job %s failed: %s", job_id, type(exc).__name__, exc_info=False
        )
        mark_failed(job=job, error=EXPORT_FAILED)
        return
    mark_succeeded(job=job, result=result)
    record_system_audit(
        job.tenant_id,
        "export_succeeded",
        job,
        context=audit_details(job),
        actor_id=UUID(actor_id),
    )


@shared_task
def sweep_report_schedules() -> dict[str, int]:
    """Every 15 minutes: start the due runs and send what is waiting, in every school."""
    from apps.reporting_analytics.schedules.sweep import sweep_school

    return for_each_tenant(sweep_school, job="report-schedules-sweep", atomic=False)


@shared_task(
    base=TenantAwareTask,
    time_limit=settings.REPORT_DELIVERY_TIME_LIMIT_SECONDS,
    soft_time_limit=max(settings.REPORT_DELIVERY_TIME_LIMIT_SECONDS - _SOFT_LIMIT_MARGIN, 1),
)
def deliver_report(*, tenant_id: str, delivery_id: str) -> None:
    """One recipient's scheduled report. A repeated message finds it claimed and does nothing."""
    # `schedules.delivery` imports this module to queue the task.
    from apps.reporting_analytics.schedules.delivery import deliver

    deliver(tenant_id=UUID(tenant_id), delivery_id=UUID(delivery_id))


@shared_task
def prune_report_files() -> dict[str, int]:
    """Daily: delete the files of exports and scheduled reports past their retention."""
    from apps.reporting_analytics.retention import prune_school_files

    return for_each_tenant(prune_school_files, job="report-files-prune", atomic=False)
