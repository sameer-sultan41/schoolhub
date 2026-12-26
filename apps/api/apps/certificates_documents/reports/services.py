"""Certificate report exports: queueing one, making its file, and finding the file again."""

from __future__ import annotations

import datetime
import uuid
from typing import Any

from django.utils import timezone

from apps.certificates_documents.job_requester import JobRefused, requester
from apps.certificates_documents.reports.builders import REPORTS, ReportFilters, build_rows
from apps.certificates_documents.tasks import export_certificate_report_task
from apps.certificates_documents.uploads import REPORT_EXPORT
from core.exports import tabular
from core.files.models import File
from core.files.services import create_ready_file, servable_file
from core.jobs.models import BackgroundJob
from core.jobs.services import create_job, enqueue_job
from core.tenancy.context import tenant_atomic
from core.tenancy.models import Tenant

REPORT_EXPORT_JOB = "certificates.report_export"
# The file keeps the rows its requester could read when it was made, so it closes after a day.
DOWNLOAD_WINDOW = datetime.timedelta(hours=24)

REQUESTER_GONE = "The person who asked for this report can no longer sign in."
REQUESTER_NOT_ALLOWED = "The person who asked for this report may no longer read it."


def queue_export(
    *, tenant_id: uuid.UUID, actor_id: uuid.UUID, kind: str, filters: ReportFilters, fmt: str
) -> BackgroundJob:
    job = create_job(
        tenant_id=tenant_id,
        job_type=REPORT_EXPORT_JOB,
        payload={"kind": kind, "format": fmt, "filters": filters.as_payload()},
        actor_id=actor_id,
    )
    enqueue_job(job=job, task=export_certificate_report_task)
    return job


def export_report(job: BackgroundJob, *, actor_id: uuid.UUID) -> dict[str, Any]:
    """Build the job's report again and store it as a file.

    The requester's account, key and record scope are read now, never taken from the job.
    """
    kind, fmt = job.payload["kind"], job.payload["format"]
    report = REPORTS[kind]
    with tenant_atomic(job.tenant_id):
        user = requester(
            job.tenant_id,
            actor_id,
            permission=report.permission,
            gone=REQUESTER_GONE,
            not_allowed=REQUESTER_NOT_ALLOWED,
        )
        rows = build_rows(
            kind,
            filters=ReportFilters.from_payload(job.payload["filters"]),
            user=user,
            tenant=Tenant.objects.get(pk=job.tenant_id),
        )
        try:
            data, mime_type, extension = tabular.render(rows, fmt=fmt, title=report.title)
        except tabular.ReportTooLargeForFormat as exc:
            raise JobRefused(str(exc)) from exc
        file = create_ready_file(
            tenant_id=job.tenant_id,
            purpose=REPORT_EXPORT.key,
            original_name=f"certificates-{kind}.{extension}",
            mime_type=mime_type,
            data=data,
            actor_id=actor_id,
        )
    return {"result_file_id": str(file.pk), "rows": len(rows), "format": fmt}


def exported_file(job_id: uuid.UUID, *, user_id: uuid.UUID, kind: str) -> File | None:
    """The file of this person's own export of this report, for `DOWNLOAD_WINDOW` once ready."""
    job = BackgroundJob.objects.filter(
        pk=job_id,
        created_by=user_id,
        job_type=REPORT_EXPORT_JOB,
        payload__kind=kind,
        finished_at__gt=timezone.now() - DOWNLOAD_WINDOW,
    ).first()
    file_id = (job.result or {}).get("result_file_id") if job is not None else None
    if file_id is None:
        return None
    return servable_file(File.objects.filter(pk=file_id, purpose=REPORT_EXPORT.key).first())
