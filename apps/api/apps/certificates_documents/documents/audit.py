"""What an audit row records about a document.

Merge values, the purpose and a cancel reason can hold personal data, and an audit row is never
deleted. So a row names what changed, and the document itself keeps the text.
"""

from __future__ import annotations

import uuid
from typing import TYPE_CHECKING, Any

from apps.certificates_documents.approvals.steps import skipped_levels
from apps.certificates_documents.models import (
    CertificateApproval,
    GeneratedDocument,
    IssuedCertificate,
)
from core.audit.services import record_audit

if TYPE_CHECKING:
    from rest_framework.request import Request

    from apps.certificates_documents.documents.services import Change
    from apps.certificates_documents.registry.services import Issued


def document_state(document: GeneratedDocument) -> dict[str, Any]:
    return {
        "status": document.status,
        "document_template_id": document.document_template_id,
        "student_id": document.student_id,
        "staff_id": document.staff_id,
        "preparer_ids": document.preparer_ids,
        "purpose_given": bool(document.purpose),
    }


def edited_state(before: GeneratedDocument, after: GeneratedDocument) -> dict[str, Any]:
    """`document_state` after an edit, with the names of the merge fields it changed."""
    old, new = before.merge_data, after.merge_data
    return {
        **document_state(after),
        "changed_fields": sorted(
            key for key in {*old, *new} if old.get(key, "") != new.get(key, "")
        ),
        "purpose_changed": before.purpose != after.purpose,
    }


def cancelled_state(document: GeneratedDocument) -> dict[str, Any]:
    return {**document_state(document), "reason_given": bool(document.cancel_reason)}


def submitted_state(before: GeneratedDocument, after: GeneratedDocument) -> dict[str, Any]:
    """The levels skipped at once show too; an approval nobody gave has no steps."""
    return {
        **edited_state(before, after),
        "steps": after.approvals.count(),
        "skipped_levels": skipped_levels(after),
    }


def record_submitted(request: Request, change: Change) -> None:
    record_audit(
        request,
        "submit",
        change.after,
        before=document_state(change.before),
        after=submitted_state(change.before, change.after),
    )


def decided_state(document: GeneratedDocument, step: CertificateApproval) -> dict[str, Any]:
    """The step decided, and the levels skipped because nobody could decide them."""
    return {
        **document_state(document),
        "level": step.level,
        "decision": step.decision,
        "note_given": bool(step.note),
        "skipped_levels": skipped_levels(document),
    }


def issued_state(
    document: GeneratedDocument, certificate: IssuedCertificate, *, transfer_linked: bool
) -> dict[str, Any]:
    """Without the verification code, which opens the public check, or the holder's name."""
    return {
        **document_state(document),
        "certificate_id": certificate.pk,
        "certificate_type": certificate.certificate_type,
        "academic_session_id": certificate.academic_session_id,
        "auto_approved": certificate.auto_approved,
        "expiry_given": certificate.expires_at is not None,
        "transfer_linked": transfer_linked,
    }


def record_issued(request: Request, issued: Issued) -> None:
    record_audit(
        request,
        "issue",
        issued.after,
        before=document_state(issued.before),
        after=issued_state(
            issued.after, issued.certificate, transfer_linked=issued.transfer_linked
        ),
    )


def duplicated_state(certificate: IssuedCertificate) -> dict[str, Any]:
    return {
        **issued_state(certificate.generated_document, certificate, transfer_linked=False),
        "original_certificate_id": certificate.original_certificate_id,
    }


def revoked_state(certificate: IssuedCertificate, duplicate_ids: list[uuid.UUID]) -> dict[str, Any]:
    return {
        "status": certificate.status,
        "document_id": certificate.generated_document_id,
        "certificate_type": certificate.certificate_type,
        "is_duplicate": certificate.is_duplicate,
        "revoked_duplicate_ids": duplicate_ids,
        "reason_given": bool(certificate.revoke_reason),
    }


def reassigned_state(document: GeneratedDocument, step: CertificateApproval) -> dict[str, Any]:
    return {
        **document_state(document),
        "level": step.level,
        "assignee_user_id": step.assignee_user_id,
        "reason_given": bool(step.note),
    }
