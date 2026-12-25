"""Celery tasks for certificates-documents.

`TenantAwareTask` binds only the Python-side tenant, so every database step opens
`tenant_atomic` (tenancy.md §8).
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING
from uuid import UUID

from celery import shared_task
from django.conf import settings

from core.tenancy.tasks import TenantAwareTask

if TYPE_CHECKING:
    from apps.certificates_documents.models import DocumentStatus, GeneratedDocument
    from core.jobs.models import BackgroundJob

logger = logging.getLogger(__name__)

RENDER_JOB_FAILED = "The certificates could not be rendered. Try again."
RENDER_JOB_TIMED_OUT = "Making the PDFs took too long. Make the ones left one at a time."
BULK_GENERATE_JOB_FAILED = "The documents could not be generated. Try again."
BULK_GENERATE_JOB_STOPPED = (
    "This stopped before it finished. Some documents were already made: check the drafts before "
    "asking again."
)
BULK_GENERATE_JOB_UNCOUNTED = (
    "This stopped before it finished. Some documents may already be made: check the drafts before "
    "asking again."
)
REPORT_EXPORT_JOB_FAILED = "The report could not be exported. Try again."
# Seconds between the soft limit, which records what is left, and the hard one, which kills.
_SOFT_LIMIT_MARGIN = 60


@shared_task(base=TenantAwareTask)
def notify_certificate_requested(*, tenant_id: str, document_id: str) -> None:
    """Tell the office about a portal request, unless the office was told or it is no longer open.

    Finding who to tell runs scope checks for every key holder, too much for the family's request.
    """
    from apps.certificates_documents import notifications
    from apps.certificates_documents.models import DocumentStatus
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(UUID(tenant_id)):
        document = _locked(document_id, DocumentStatus.DRAFT)
        if document is not None and not notifications.already_notified(document):
            notifications.notify_request_received(document)


@shared_task(base=TenantAwareTask)
def notify_certificate_approvers(*, tenant_id: str, document_id: str) -> None:
    """Tell whoever can decide the document's current step, read now and not when it was queued.

    A person is told once each time the step is assigned: a second delivery tells nobody twice, and
    a new assignee is told even if they were told before the step was theirs alone.
    """
    from django.db.models import prefetch_related_objects

    from apps.certificates_documents import notifications
    from apps.certificates_documents.approvals.eligibility import alive_approvals, current_step
    from apps.certificates_documents.models import DocumentStatus
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(UUID(tenant_id)):
        document = _locked(document_id, DocumentStatus.PENDING_APPROVAL)
        if document is None:
            return
        # One read of the steps for every candidate approver.
        prefetch_related_objects([document], alive_approvals())
        step = current_step(document)
        if step is not None:
            notifications.notify_step_waiting(step, document)


@shared_task(base=TenantAwareTask)
def notify_certificate_rejected(*, tenant_id: str, document_id: str) -> None:
    """Tell a rejected document's preparers and requester, once."""
    from apps.certificates_documents import notifications
    from apps.certificates_documents.models import DocumentStatus
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(UUID(tenant_id)):
        document = _locked(document_id, DocumentStatus.REJECTED)
        if document is not None and not notifications.already_notified(
            document, notifications.REJECTED
        ):
            notifications.notify_rejected(document)


@shared_task(
    base=TenantAwareTask,
    bind=True,
    time_limit=settings.CERTIFICATE_RENDER_TIME_LIMIT_SECONDS,
    soft_time_limit=max(settings.CERTIFICATE_RENDER_TIME_LIMIT_SECONDS - _SOFT_LIMIT_MARGIN, 1),
)
def render_certificates_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """Render and store the PDFs of the job's certificates (`registry.pdfs`).

    Safe to run twice: a second delivery finds the job claimed, and a stored PDF is never replaced.
    The job succeeds with its failures listed. It fails when the run itself breaks, or when it runs
    out of time, and then lists the certificates left, which `:render` can still make.
    """
    from apps.certificates_documents.registry.pdfs import render_job
    from core.jobs.services import claim_queued_job, mark_failed, mark_succeeded

    job = claim_queued_job(tenant_id=UUID(tenant_id), job_id=job_id)
    if job is None:
        return
    try:
        result = render_job(job, actor_id=UUID(actor_id))
    except Exception as exc:
        # No message or traceback: a database error can quote the row's values.
        logger.exception(
            "certificate render job %s failed: %s", job_id, type(exc).__name__, exc_info=False
        )
        mark_failed(job=job, error=RENDER_JOB_FAILED)
        return
    if result["remaining"]:
        mark_failed(job=job, error=RENDER_JOB_TIMED_OUT, result=result)
        return
    mark_succeeded(job=job, result=result)


@shared_task(base=TenantAwareTask, bind=True)
def bulk_generate_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """Make the job's drafts (`bulk.services`), as the person who asked is allowed to now.

    Nothing restarts a job. One that breaks part-way keeps its drafts and fails with their number,
    because a new request is a new job and drafts the same people again.
    """
    from apps.certificates_documents.bulk.services import GenerationStopped, generate_job
    from apps.certificates_documents.job_requester import JobRefused
    from core.jobs.services import claim_queued_job, mark_failed, mark_succeeded

    job = claim_queued_job(tenant_id=UUID(tenant_id), job_id=job_id)
    if job is None:
        return
    try:
        result = generate_job(job, actor_id=UUID(actor_id))
    except JobRefused as refusal:
        mark_failed(job=job, error=refusal.message)
        return
    except Exception as exc:
        stopped = exc if isinstance(exc, GenerationStopped) else None
        # No message or traceback: a database error can quote the row's values.
        logger.exception(
            "bulk generate job %s failed: %s",
            job_id,
            type(stopped.__cause__ if stopped else exc).__name__,
            exc_info=False,
        )
        error, made = _generated_before_stopping(job, total=stopped.total if stopped else None)
        mark_failed(job=job, error=error, result=made)
        return
    mark_succeeded(job=job, result=result)


def _generated_before_stopping(
    job: BackgroundJob, *, total: int | None
) -> tuple[str, dict[str, int] | None]:
    """A broken job's message, and its result when it had made drafts."""
    from apps.certificates_documents.bulk.services import drafts_made

    try:
        generated = drafts_made(job)
    except Exception as exc:
        logger.exception(
            "bulk generate job %s: counting its drafts failed: %s",
            job.pk,
            type(exc).__name__,
            exc_info=False,
        )
        return BULK_GENERATE_JOB_UNCOUNTED, None
    if not generated:
        return BULK_GENERATE_JOB_FAILED, None
    known = {} if total is None else {"total": total}
    return BULK_GENERATE_JOB_STOPPED, {**known, "generated": generated}


@shared_task(base=TenantAwareTask, bind=True)
def export_certificate_report_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """Make the job's report file, as its requester is allowed to now (`reports.services`)."""
    from apps.certificates_documents.job_requester import JobRefused
    from apps.certificates_documents.reports.services import export_report
    from core.jobs.services import claim_queued_job, mark_failed, mark_succeeded

    job = claim_queued_job(tenant_id=UUID(tenant_id), job_id=job_id)
    if job is None:
        return
    try:
        result = export_report(job, actor_id=UUID(actor_id))
    except JobRefused as refusal:
        mark_failed(job=job, error=refusal.message)
        return
    except Exception as exc:
        # No message or traceback: a database error can quote the row's values.
        logger.exception(
            "certificate report job %s failed: %s", job_id, type(exc).__name__, exc_info=False
        )
        mark_failed(job=job, error=REPORT_EXPORT_JOB_FAILED)
        return
    mark_succeeded(job=job, result=result)


@shared_task(base=TenantAwareTask)
def notify_certificate_issued(*, tenant_id: str, certificate_id: str) -> None:
    """Tell the family and the preparers once the PDF can be downloaded, once per certificate.

    The certificate's row stays locked while its status is read and the notice written, so a
    revocation is either seen here or waits and comes after the notice.
    """
    from apps.certificates_documents import notifications
    from apps.certificates_documents.models import CertificateStatus
    from apps.certificates_documents.registry.pdfs import lock_certificate
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(UUID(tenant_id)):
        certificate = lock_certificate(certificate_id)
        document = certificate.generated_document
        if (
            certificate.status == CertificateStatus.ISSUED
            and document.file_id is not None
            and not notifications.already_notified(document, notifications.ISSUED)
        ):
            notifications.notify_issued(document)


@shared_task(base=TenantAwareTask)
def notify_certificate_revoked(*, tenant_id: str, certificate_id: str) -> None:
    """Tell the family and the preparers, once per revoke request.

    The duplicates revoked with an original have no notice of their own.
    """
    from apps.certificates_documents import notifications
    from apps.certificates_documents.registry.pdfs import lock_certificate
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(UUID(tenant_id)):
        certificate = lock_certificate(certificate_id)
        if not notifications.already_notified(
            certificate.generated_document, notifications.REVOKED
        ):
            notifications.notify_revoked(certificate)


def _locked(document_id: str, status: DocumentStatus) -> GeneratedDocument | None:
    """The document while it has ``status``, locked: a second delivery of a task waits here, then
    sees the first one's notice."""
    from apps.certificates_documents.models import GeneratedDocument

    return (
        GeneratedDocument.objects.alive()
        .select_for_update(of=("self",))
        .select_related("student", "staff", "document_template")
        .filter(pk=document_id, status=status)
        .first()
    )
