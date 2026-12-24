"""Business rules for application documents (module doc §7.2, §11, §12).

A document is attached `pending`, then verified or rejected once. A rejection asks
the applicant to upload again (`admissions.document-rejected`) and moves an
application under review to `documents_pending`; verifying the last required
document moves it back. The public upload flow (D3) attaches through the same
`attach_document`.
"""

from __future__ import annotations

import uuid

from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import ValidationError

from apps.admissions.applications.services import is_closed, missing_documents
from apps.admissions.applications.state import assert_transition
from apps.admissions.constants import MAX_UPLOADS_PER_APPLICATION, MAX_UPLOADS_PER_TYPE
from apps.admissions.models import (
    Application,
    ApplicationDocument,
    ApplicationDocumentUpload,
    ApplicationStatus,
    DocumentType,
    VerificationStatus,
)
from apps.admissions.tasks import notify_document_rejected
from apps.admissions.uploads import APPLICATION_DOCUMENT
from core.api.exceptions import CodedAPIException, DomainRuleViolation
from core.files.models import File, FileStatus
from core.files.services import assert_file_usable


class UploadLimitReached(CodedAPIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "This application holds as many uploads as it may."
    default_code = "upload_limit_reached"


def assert_upload_room(application: Application, document_type: str) -> None:
    """The caps (D6), counting live documents and live pending public upload slots.

    Per application every live document counts, rejected ones too: that is the abuse bound.
    Per type a rejected document does not, so rejections never lock a parent out of
    uploading that type again. A slot whose File the sweep removed counts for nothing.
    Call it with the application row locked, so a concurrent upload cannot pass it too.
    """
    documents = ApplicationDocument.objects.alive().filter(application=application)
    pending = ApplicationDocumentUpload.objects.alive().filter(
        application=application, file__status=FileStatus.PENDING, file__deleted_at__isnull=True
    )
    if documents.count() + pending.count() >= MAX_UPLOADS_PER_APPLICATION:
        raise UploadLimitReached(
            f"An application holds at most {MAX_UPLOADS_PER_APPLICATION} documents."
        )
    same_type = documents.filter(document_type=document_type).exclude(
        verification_status=VerificationStatus.REJECTED
    )
    if same_type.count() + pending.filter(document_type=document_type).count() >= (
        MAX_UPLOADS_PER_TYPE
    ):
        raise UploadLimitReached(
            f"An application holds at most {MAX_UPLOADS_PER_TYPE} documents of one type."
        )


def _assert_open(application: Application) -> None:
    if application.deleted_at is not None or is_closed(application):
        raise DomainRuleViolation("This application is closed; its documents cannot change.")


@transaction.atomic
def attach_document(
    *,
    application: Application,
    document_type: str,
    file: File,
    actor_id: uuid.UUID | None,
    title: str = "",
) -> ApplicationDocument:
    """A `pending` document for a confirmed upload of the admissions purpose."""
    application = Application.objects.select_for_update(of=("self",)).get(pk=application.pk)
    _assert_open(application)
    title = title.strip()
    if document_type == DocumentType.OTHER and not title:
        raise ValidationError({"title": "Name the document."})
    if file.tenant_id != application.tenant_id:
        raise ValidationError({"file_id": "File not found."})
    assert_file_usable(file=file, purpose=APPLICATION_DOCUMENT.key, field="file_id")
    if ApplicationDocument.objects.alive().filter(file=file).exists():
        raise ValidationError({"file_id": "This file is already attached to a document."})

    assert_upload_room(application, document_type)
    return ApplicationDocument.objects.create(
        tenant_id=application.tenant_id,
        application=application,
        document_type=document_type,
        title=title,
        file=file,
        verification_status=VerificationStatus.PENDING,
        created_by=actor_id,
        updated_by=actor_id,
    )


def _locked(document: ApplicationDocument) -> ApplicationDocument:
    """The document and its application under `SELECT ... FOR UPDATE`, application first.

    `attach_document` locks the application too, so every path takes the locks in one order.
    """
    application = (
        Application.objects.select_for_update(of=("self",))
        .select_related("admission_campaign")
        .get(pk=document.application_id)
    )
    locked = ApplicationDocument.objects.select_for_update(of=("self",)).get(pk=document.pk)
    locked.application = application
    return locked


def _assert_pending(document: ApplicationDocument) -> None:
    if document.verification_status != VerificationStatus.PENDING:
        raise DomainRuleViolation("Only a document waiting for verification can be decided.")


def _decide(document: ApplicationDocument, outcome: str, actor_id: uuid.UUID) -> None:
    document.verification_status = outcome
    document.verified_by = actor_id
    document.verified_at = timezone.now()
    document.updated_by = actor_id


def _move(application: Application, to: str, actor_id: uuid.UUID) -> None:
    assert_transition(application, to)
    application.status = to
    application.updated_by = actor_id
    application.save(update_fields=["status", "updated_by", "updated_at"])


@transaction.atomic
def verify_document(*, document: ApplicationDocument, actor_id: uuid.UUID) -> ApplicationDocument:
    """Verify; with every required document verified, `documents_pending → under_review`."""
    document = _locked(document)
    application = document.application
    _assert_open(application)
    _assert_pending(document)
    _decide(document, VerificationStatus.VERIFIED, actor_id)
    document.save()
    if application.status == ApplicationStatus.DOCUMENTS_PENDING and not missing_documents(
        application
    ):
        _move(application, ApplicationStatus.UNDER_REVIEW, actor_id)
    return document


@transaction.atomic
def reject_document(
    *, document: ApplicationDocument, reason: str, actor_id: uuid.UUID
) -> ApplicationDocument:
    """Reject with a reason; the applicant is asked to upload again after commit."""
    reason = (reason or "").strip()
    if not reason:
        raise ValidationError({"reason": "Say why the document is rejected."})
    document = _locked(document)
    application = document.application
    _assert_open(application)
    _assert_pending(document)
    _decide(document, VerificationStatus.REJECTED, actor_id)
    document.rejection_reason = reason
    document.save()
    # Only when a required type now has no verified document: a rejected extra changes nothing.
    if application.status == ApplicationStatus.UNDER_REVIEW and missing_documents(application):
        _move(application, ApplicationStatus.DOCUMENTS_PENDING, actor_id)

    tenant_id, document_id = str(document.tenant_id), str(document.pk)
    transaction.on_commit(
        lambda: notify_document_rejected.delay(tenant_id=tenant_id, document_id=document_id)
    )
    return document
