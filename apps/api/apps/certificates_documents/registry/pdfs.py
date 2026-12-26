"""An issued certificate's PDF: rendered once from what was frozen at issue, then never replaced.

A render prints the document's `merge_data` and its own template version, and reads nothing again
from the student or staff record. Lock order: the document's row, then the certificate's, the order
`registry.services` takes them in.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Sequence
from functools import partial
from typing import TYPE_CHECKING

from celery.exceptions import SoftTimeLimitExceeded
from django.db import transaction
from django.utils import timezone

from apps.certificates_documents.models import GeneratedDocument, IssuedCertificate
from apps.certificates_documents.registry.verification import verification_url
from apps.certificates_documents.rendering.images import ImageUnavailable
from apps.certificates_documents.rendering.layout import IssueStamp, document_html
from apps.certificates_documents.rendering.qr import qr_data_uri
from apps.certificates_documents.tasks import notify_certificate_issued, render_certificates_task
from apps.certificates_documents.uploads import CERTIFICATE_PDF
from core.api.exceptions import DomainRuleViolation
from core.documents import render_pdf
from core.files.services import create_ready_file
from core.jobs.services import create_job, enqueue_job, update_progress_if_due
from core.rbac.models import User
from core.tenancy.context import tenant_atomic

if TYPE_CHECKING:
    from core.jobs.models import BackgroundJob

logger = logging.getLogger(__name__)

RENDER_JOB = "certificates.render"
IMAGE_UNAVAILABLE = "image_unavailable"
RENDER_FAILED = "render_failed"
ALREADY_RENDERED = "This certificate already has its PDF, which is never replaced."


def queue_render(certificate: IssuedCertificate, *, actor_id: uuid.UUID) -> BackgroundJob:
    return queue_renders([certificate], actor_id=actor_id)


def queue_renders(
    certificates: Sequence[IssuedCertificate], *, actor_id: uuid.UUID
) -> BackgroundJob:
    """Queue one job for all their PDFs, sent once the caller's transaction commits."""
    job = create_job(
        tenant_id=certificates[0].tenant_id,
        job_type=RENDER_JOB,
        payload={"certificate_ids": [str(certificate.pk) for certificate in certificates]},
        actor_id=actor_id,
    )
    enqueue_job(job=job, task=render_certificates_task)
    return job


def retry_render(certificate: IssuedCertificate, *, actor_id: uuid.UUID) -> BackgroundJob:
    """Queue the PDF of a certificate whose render failed. A revoked one still gets its record."""
    if certificate.generated_document.file_id is not None:
        raise DomainRuleViolation({"file_id": ALREADY_RENDERED})
    return queue_render(certificate, actor_id=actor_id)


def render_job(job: BackgroundJob, *, actor_id: uuid.UUID) -> dict:
    """Render each of the job's certificates that has no PDF; one failure does not stop the rest.

    Out of time, it stops and lists the certificates it did not finish under `remaining`.
    """
    tenant_id = job.tenant_id
    waiting = _without_pdf(job)
    rendered, last_progress = 0, 0
    failures: list[dict[str, str]] = []
    remaining: list[dict[str, str]] = []
    try:
        for done, (certificate_id, serial_number) in enumerate(waiting, start=1):
            try:
                rendered += render_certificate(
                    certificate_id, tenant_id=tenant_id, actor_id=actor_id
                )
            except SoftTimeLimitExceeded:
                raise
            except Exception as exc:
                # No message or traceback: a database error can quote the row's values.
                logger.exception(
                    "rendering certificate %s failed: %s",
                    certificate_id,
                    type(exc).__name__,
                    exc_info=False,
                )
                reason = IMAGE_UNAVAILABLE if isinstance(exc, ImageUnavailable) else RENDER_FAILED
                failures.append({**_named(certificate_id, serial_number), "reason": reason})
            last_progress = update_progress_if_due(
                job=job, done=done, total=len(waiting), last_written=last_progress
            )
    except SoftTimeLimitExceeded:
        # Read again: the limit can fall just after a PDF was stored.
        failed = {failure["certificate_id"] for failure in failures}
        left = _without_pdf(job)
        remaining = [_named(pk, serial) for pk, serial in left if str(pk) not in failed]
        rendered = len(waiting) - len(left)
    return {
        "rendered": rendered,
        "failed": len(failures),
        "failures": failures,
        "remaining": remaining,
    }


def _without_pdf(job: BackgroundJob) -> list[tuple[uuid.UUID, str]]:
    with tenant_atomic(job.tenant_id):
        return list(
            IssuedCertificate.objects.filter(
                pk__in=job.payload["certificate_ids"], generated_document__file__isnull=True
            )
            .order_by("issued_at", "id")
            .values_list("pk", "serial_number")
        )


def _named(certificate_id: uuid.UUID, serial_number: str) -> dict[str, str]:
    return {"certificate_id": str(certificate_id), "serial_number": serial_number}


def render_certificate(
    certificate_id: uuid.UUID, *, tenant_id: uuid.UUID, actor_id: uuid.UUID
) -> bool:
    """Render and store one PDF; False when another run stored it first."""
    with tenant_atomic(tenant_id):
        certificate = IssuedCertificate.objects.select_related(
            "tenant", "original_certificate", "generated_document__document_template__tenant"
        ).get(pk=certificate_id)
        page = _page(certificate)
    # Outside a transaction: a render takes seconds and must not hold a lock or a connection.
    return _store(certificate, render_pdf(page), actor_id=actor_id)


def lock_certificate(certificate_id: uuid.UUID | str) -> IssuedCertificate:
    """The certificate with its document, both locked, the document first."""
    document = (
        GeneratedDocument.objects.alive()
        .select_for_update(of=("self",))
        .select_related("student", "staff", "document_template")
        .get(issued_certificate__pk=certificate_id)
    )
    certificate = IssuedCertificate.objects.select_for_update().get(pk=certificate_id)
    certificate.generated_document = document
    return certificate


def _page(certificate: IssuedCertificate) -> str:
    document = certificate.generated_document
    original = certificate.original_certificate
    zone = certificate.tenant.zone
    link = verification_url(certificate)
    stamp = IssueStamp(
        serial_number=certificate.serial_number,
        issued_on=timezone.localdate(certificate.issued_at, zone),
        verify_url=link,
        qr_image=qr_data_uri(link),
        approver_name=_approver_name(certificate),
        original_serial=original.serial_number if original else "",
        original_issued_on=timezone.localdate(original.issued_at, zone) if original else None,
    )
    return document_html(
        template=document.document_template,
        merge_data=document.merge_data,
        mode="duplicate" if original else "issued",
        issue=stamp,
        show_signatures=True,
    )


def _approver_name(certificate: IssuedCertificate) -> str:
    """Never the email `get_full_name` falls back to: this is printed."""
    if certificate.approved_by is None:
        return ""
    approver = User.objects.filter(
        pk=certificate.approved_by, tenant_id=certificate.tenant_id
    ).first()
    return f"{approver.first_name} {approver.last_name}".strip() if approver else ""


def _store(certificate: IssuedCertificate, pdf: bytes, *, actor_id: uuid.UUID) -> bool:
    tenant_id = certificate.tenant_id
    with tenant_atomic(tenant_id):
        document = lock_certificate(certificate.pk).generated_document
        if document.file_id is not None:
            return False
        document.file = create_ready_file(
            tenant_id=tenant_id,
            purpose=CERTIFICATE_PDF.key,
            original_name=f"{certificate.serial_number.replace('/', '-')}.pdf",
            mime_type="application/pdf",
            data=pdf,
            actor_id=actor_id,
        )
        document.updated_by = actor_id
        document.save(update_fields=["file", "updated_by", "updated_at"])
        # The task decides whether anyone is told. A queue that is down does not lose the PDF.
        transaction.on_commit(
            partial(
                notify_certificate_issued.delay,
                tenant_id=str(tenant_id),
                certificate_id=str(certificate.pk),
            ),
            robust=True,
        )
    return True
