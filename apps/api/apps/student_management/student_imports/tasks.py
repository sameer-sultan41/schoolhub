"""The student import's background job. `student_management/tasks.py` exposes it to Celery."""

from __future__ import annotations

import logging
import uuid
from types import TracebackType

from celery import shared_task

from apps.student_management.student_imports.lookups import load_lookups
from apps.student_management.student_imports.plan import plan_file
from apps.student_management.student_imports.report import check_report
from apps.student_management.student_imports.rows import read_file
from core.api.exceptions import DomainRuleViolation
from core.imports.tabular import ImportFileError
from core.jobs.models import BackgroundJob
from core.jobs.services import (
    claim_import_job,
    mark_failed,
    mark_succeeded,
    update_progress_if_due,
)
from core.tenancy.context import tenant_atomic
from core.tenancy.tasks import TenantAwareTask

logger = logging.getLogger(__name__)

IMPORT_FAILED = "The import stopped because of a problem on our side. Try again."
SESSION_CLOSED = "The academic year was closed before the file was read. Choose an open one."


class _Progress:
    def __init__(self, job: BackgroundJob, *, total: int) -> None:
        self._job = job
        self._total = total
        self._written = 0

    def __call__(self, done: int) -> None:
        self._written = update_progress_if_due(
            job=self._job, done=done, total=self._total, last_written=self._written
        )


def _without_text(failure: Exception) -> tuple[type[Exception], Exception, TracebackType | None]:
    """Log details with the failure's type and stack. Its text may quote a cell."""
    return RuntimeError, RuntimeError(type(failure).__name__), failure.__traceback__


@shared_task(base=TenantAwareTask, bind=True)
def check_student_import_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """`POST /student-imports` with `mode=check`: report what the file would do, change nothing."""
    tenant = uuid.UUID(tenant_id)
    claimed = claim_import_job(tenant_id=tenant, job_id=job_id)
    if claimed is None:
        return
    job, content = claimed
    try:
        rows = read_file(filename=job.payload["filename"], data=content)
        with tenant_atomic(tenant):
            lookups = load_lookups(
                actor_id=uuid.UUID(actor_id),
                session_id=uuid.UUID(job.payload["academic_session_id"]),
            )
        plan = plan_file(
            rows,
            lookups=lookups,
            date_format=job.payload["date_format"],
            on_row=_Progress(job, total=len(rows)),
        )
        mark_succeeded(job=job, result=check_report(plan))
    except ImportFileError as refusal:
        mark_failed(job=job, error=str(refusal))
    except DomainRuleViolation:
        mark_failed(job=job, error=SESSION_CLOSED)
    except Exception as failure:
        logger.exception("student import %s failed", job_id, exc_info=_without_text(failure))
        mark_failed(job=job, error=IMPORT_FAILED)
