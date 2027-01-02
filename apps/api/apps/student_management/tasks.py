"""Celery tasks for student-management's background jobs (module doc §16).

Thin by the same convention as views: each task fetches its job row, delegates
the real work to `services`, and translates the outcome into the job's
status/progress/result — every rule lives in services.py, testable without a
broker.
"""

from __future__ import annotations

import uuid

from celery import shared_task

from apps.student_management import uploads

# Celery discovers tasks only in this module.
from apps.student_management.portal_invitations.tasks import (
    send_portal_invitations_task as send_portal_invitations_task,
)
from apps.student_management.student_imports.tasks import (
    check_student_import_task as check_student_import_task,
)
from apps.student_management.student_imports.tasks import (
    save_student_import_task as save_student_import_task,
)
from core.jobs.models import BackgroundJob
from core.jobs.services import (
    claim_import_job,
    mark_failed,
    mark_running,
    mark_succeeded,
)
from core.tenancy.context import tenant_atomic
from core.tenancy.tasks import TenantAwareTask


@shared_task(base=TenantAwareTask, bind=True)
def import_students_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """The older student-only import, kept for one release for jobs queued before the deploy."""
    claimed = claim_import_job(tenant_id=uuid.UUID(tenant_id), job_id=job_id)
    if claimed is not None:
        mark_failed(job=claimed[0], error="The student import has changed. Upload the file again.")


@shared_task(base=TenantAwareTask, bind=True)
def export_students_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    from apps.student_management.services import build_student_export_csv
    from core.files.services import create_ready_file

    with tenant_atomic(uuid.UUID(tenant_id)):
        job = BackgroundJob.objects.get(pk=job_id)
    mark_running(job=job)
    try:
        csv_bytes = build_student_export_csv(tenant_id=uuid.UUID(tenant_id))
        file = create_ready_file(
            tenant_id=uuid.UUID(tenant_id),
            purpose=uploads.STUDENT_EXPORT.key,
            original_name="students-export.csv",
            mime_type="text/csv",
            data=csv_bytes,
            actor_id=uuid.UUID(actor_id),
        )
        mark_succeeded(job=job, result={"result_file_id": str(file.pk)})
    except Exception as exc:  # noqa: BLE001
        # Not re-raised: every write above committed on its own (`TenantAwareTask` holds no
        # transaction), and the job's status is the client's only failure signal.
        mark_failed(job=job, error=str(exc))


@shared_task(base=TenantAwareTask, bind=True)
def generate_id_cards_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    from apps.student_management.id_cards.rendering import render_id_cards_pdf
    from core.files.services import create_ready_file

    with tenant_atomic(uuid.UUID(tenant_id)):
        job = BackgroundJob.objects.get(pk=job_id)
    mark_running(job=job)
    try:
        student_ids = [uuid.UUID(value) for value in job.payload["student_ids"]]
        batch = render_id_cards_pdf(student_ids=student_ids, tenant_id=uuid.UUID(tenant_id))
        file = create_ready_file(
            tenant_id=uuid.UUID(tenant_id),
            purpose=uploads.ID_CARD_BATCH.key,
            original_name="id-cards.pdf",
            mime_type="application/pdf",
            data=batch.pdf,
            actor_id=uuid.UUID(actor_id),
        )
        mark_succeeded(
            job=job,
            result={
                "result_file_id": str(file.pk),
                "count": batch.count,
                "unreadable_photos": batch.unreadable_photos,
            },
        )
    except Exception as exc:  # noqa: BLE001
        # See export_students_task's matching comment above.
        mark_failed(job=job, error=str(exc))
