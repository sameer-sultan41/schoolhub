"""Serializers for the bulk generate, submit and issue actions."""

from __future__ import annotations

import uuid
from typing import Any

from rest_framework import serializers

from apps.certificates_documents.approvals.serializers import DocumentBulkOutcomeSerializer
from apps.certificates_documents.bulk.services import (
    MAX_NAMED_PEOPLE,
    SELECTORS,
    Selection,
)
from apps.certificates_documents.documents.serializers import TypedValuesSerializer

ONE_SELECTOR = "Choose exactly one of: " + ", ".join(SELECTORS) + "."


class DocumentBulkGenerateSerializer(TypedValuesSerializer):
    """`section_id`, `class_id` or `student_ids` for a student template, `department_id` or
    `staff_ids` for a staff one. The typed values are the same for everybody."""

    document_template_id = serializers.UUIDField()
    section_id = serializers.UUIDField(required=False)
    class_id = serializers.UUIDField(required=False)
    department_id = serializers.UUIDField(required=False)
    student_ids = serializers.ListField(
        child=serializers.UUIDField(), min_length=1, max_length=MAX_NAMED_PEOPLE, required=False
    )
    staff_ids = serializers.ListField(
        child=serializers.UUIDField(), min_length=1, max_length=MAX_NAMED_PEOPLE, required=False
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        sent = [name for name in SELECTORS if name in attrs]
        if len(sent) != 1:
            raise serializers.ValidationError(ONE_SELECTOR)
        return attrs

    @property
    def selection(self) -> Selection:
        name = next(name for name in SELECTORS if name in self.validated_data)
        value: uuid.UUID | list[uuid.UUID] = self.validated_data[name]
        if isinstance(value, list):
            # A person named twice still gets one document.
            return Selection(name, list(dict.fromkeys(value)))
        return Selection(name, value)


class DocumentBulkIssueResultSerializer(serializers.Serializer):
    results = DocumentBulkOutcomeSerializer(many=True)
    render_job_id = serializers.UUIDField(
        allow_null=True,
        help_text="`GET /jobs/{render_job_id}` follows the PDFs. Null when nothing was issued.",
    )


class DocumentBulkGenerateAcceptedSerializer(serializers.Serializer):
    """202: `GET /jobs/{job_id}` follows it. Its result counts the drafts made and lists each
    person without one under `failures`, with `subject_id`, `code` and `message`. A job that stops
    part-way fails, and its result then holds only `total` and `generated`."""

    job_id = serializers.UUIDField()
    status = serializers.CharField()
