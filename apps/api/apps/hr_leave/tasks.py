"""Background work for hr_leave.

`accrue_leave_balances` is the daily beat sweep: tenant by tenant through `for_each_tenant`
(an unbound query under RLS matches nothing, so the sweep shape is what makes it work), each
tenant committing per staff member. `accrue_leave_balances_task` is the same work for one
school, for a caller that already knows which. Every sweep skips a school unless both
`module.hr` and `module.attendance` are on.

`remind_pending_leave` (escalation) and `notify_leave_coverage` (coverage) are the daily
reminder sweeps with the same gate; as they message people, they skip a suspended school too.

`close_leave_years` is the daily catch-up for year close (every ended, unclosed year, school by
school); `close_leave_year_task` is HR's on-demand `:year-close`, run as a job.

`export_hr_report_task` builds a §13 report file for `/hr-reports/{kind}:export`.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from collections.abc import Callable

from celery import shared_task

from apps.hr_leave import reminders, uploads
from apps.hr_leave.features import ATTENDANCE_FEATURE, HR_FEATURE
from apps.hr_leave.leave_balances.services import accrue_tenant_balances
from apps.hr_leave.leave_balances.year_close import close_tenant_ended_years, close_year
from apps.hr_leave.leave_year import leave_year_for
from apps.hr_leave.reports import builders
from core.exports import tabular
from core.exports.scope import MISSING_SCOPE_PERMISSION, job_scope_permission
from core.files.services import create_ready_file
from core.jobs.services import claim_queued_job, mark_failed, mark_succeeded
from core.rbac.models import User
from core.tenancy.context import tenant_atomic
from core.tenancy.features import is_feature_enabled
from core.tenancy.maintenance import for_each_tenant, operational_tenant_ids
from core.tenancy.tasks import TenantAwareTask

logger = logging.getLogger(__name__)


def _when_modules_on(step: Callable[..., int]) -> Callable[[uuid.UUID], int]:
    """``step`` for one school, or nothing unless both `module.hr` and `module.attendance` are
    on: the pair every hr route needs (`views.HrModulesEnabled`)."""

    def run(tenant_id: uuid.UUID) -> int:
        # Bound: RLS hides the school's feature override from an unbound read.
        with tenant_atomic(tenant_id):
            enabled = all(
                is_feature_enabled(key, tenant_id=tenant_id)
                for key in (HR_FEATURE, ATTENDANCE_FEATURE)
            )
        return step(tenant_id=tenant_id) if enabled else 0

    return run


@shared_task
def accrue_leave_balances() -> dict[str, int]:
    """Daily: open and recompute the current leave year's balances in every school."""
    return for_each_tenant(
        _when_modules_on(accrue_tenant_balances),
        job="hr-leave-accrue-balances",
        atomic=False,
    )


@shared_task(base=TenantAwareTask)
def accrue_leave_balances_task(*, tenant_id: str) -> int:
    """One school's accrual, the unit the sweep repeats."""
    return accrue_tenant_balances(tenant_id=uuid.UUID(tenant_id))


@shared_task
def close_leave_years() -> dict[str, int]:
    """Daily, after accrual: close every ended leave year not yet closed, in every school in use.

    A close can ask HR for work, so a suspended school's waits until it is reinstated.
    """
    return for_each_tenant(
        _when_modules_on(close_tenant_ended_years),
        job="hr-leave-close-years",
        atomic=False,
        tenant_ids=operational_tenant_ids(),
    )


@shared_task
def remind_pending_leave() -> dict[str, int]:
    """Daily: escalate staff leave requests that have waited on a step for the school's N days."""
    return for_each_tenant(
        _when_modules_on(reminders.send_escalations),
        job="hr-leave-escalations",
        atomic=False,
        tenant_ids=operational_tenant_ids(),
    )


@shared_task
def notify_leave_coverage() -> dict[str, int]:
    """Daily: tell managers and HR about approved leave that starts today."""
    return for_each_tenant(
        _when_modules_on(reminders.send_coverage_notices),
        job="hr-leave-coverage",
        atomic=False,
        tenant_ids=operational_tenant_ids(),
    )


@shared_task(base=TenantAwareTask, bind=True)
def close_leave_year_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """HR's `:year-close`: close the leave year ending on the job's `year_end`.

    The result is on the job (`closed`, `carried_total`, `deferred_reason`, `overdrawn`), which
    is what a client polling `GET /jobs/{id}` shows.
    """
    tenant = uuid.UUID(tenant_id)
    job = claim_queued_job(tenant_id=tenant, job_id=job_id)
    if job is None:
        return
    try:
        year_end = datetime.date.fromisoformat(job.payload["year_end"])
        with tenant_atomic(tenant):
            year = leave_year_for(year_end)
        if year.end != year_end:
            raise ValueError("year_end is not the last day of a leave year.")
        result = close_year(tenant_id=tenant, year=year, actor_id=uuid.UUID(actor_id))
        mark_succeeded(job=job, result=result.as_payload())
    except Exception as exc:
        # The job row is the only place a poller can learn this failed (as the exports do).
        logger.exception("year close job %s failed for tenant %s", job_id, tenant_id)
        mark_failed(job=job, error=str(exc))


@shared_task(base=TenantAwareTask, bind=True)
def export_hr_report_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """One §13 report as a file: the rows `GET /hr-reports/{kind}` builds, rebuilt here.

    The scope is rebuilt too, from the requester under the key the enqueuing request was
    admitted on (`scope_permission`, core/exports/scope.py), by the same builder, so the file
    never covers more staff than the requester could read. A job without that key fails.
    """
    tenant = uuid.UUID(tenant_id)
    job = claim_queued_job(tenant_id=tenant, job_id=job_id)
    if job is None:
        return
    permission = job_scope_permission(job.payload)
    if permission is None:
        mark_failed(job=job, error=MISSING_SCOPE_PERMISSION)
        return
    try:
        payload = job.payload
        kind = payload["kind"]
        fmt = payload["format"]
        with tenant_atomic(tenant):
            requester = User.objects.get(pk=payload["requested_by"])
            rows = builders.build_rows(
                kind,
                filters=builders.ReportFilters.from_payload(payload["filters"]),
                user=requester,
                permission=permission,
            )
            data, mime_type, extension = tabular.render(
                builders.tabular_rows(rows), fmt=fmt, title=builders.TITLES[kind]
            )
            file = create_ready_file(
                tenant_id=tenant,
                purpose=uploads.REPORT_EXPORT.key,
                original_name=f"hr-{kind}.{extension}",
                mime_type=mime_type,
                data=data,
                actor_id=uuid.UUID(actor_id),
            )
        mark_succeeded(
            job=job, result={"result_file_id": str(file.pk), "rows": len(rows), "format": fmt}
        )
    except Exception as exc:
        # The job row is the only place a poller can learn this failed.
        logger.exception("HR report export job %s failed for tenant %s", job_id, tenant_id)
        mark_failed(job=job, error=str(exc))
