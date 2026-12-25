"""The file a finished job of this module left, for the user who started the job."""

from __future__ import annotations

import uuid
from typing import NamedTuple

from core.files.models import File
from core.files.services import servable_file
from core.jobs.models import BackgroundJob, JobStatus


class JobFile(NamedTuple):
    job: BackgroundJob
    file: File


def finished_job_file(*, job_id: uuid.UUID, job_type: str, owner_id: uuid.UUID) -> JobFile | None:
    """The file of a finished ``job_type`` job ``owner_id`` started; anyone else's is not found."""
    job = BackgroundJob.objects.filter(
        pk=job_id, job_type=job_type, created_by=owner_id, status=JobStatus.SUCCEEDED
    ).first()
    if job is None:
        return None
    file = servable_file(File.objects.filter(pk=(job.result or {}).get("result_file_id")).first())
    return JobFile(job, file) if file is not None else None
