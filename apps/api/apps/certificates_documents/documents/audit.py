"""What an audit row records about a document.

Merge values, the purpose and a cancel reason can hold personal data, and an audit row is never
deleted. So a row names what changed, and the document itself keeps the text.
"""

from __future__ import annotations

from typing import Any

from apps.certificates_documents.models import GeneratedDocument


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
