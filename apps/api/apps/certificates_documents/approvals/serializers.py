"""Serializers for approval decisions and `/certificate-approvals`."""

from __future__ import annotations

from uuid import UUID

from rest_framework import serializers

from apps.certificates_documents.approvals.eligibility import current_step
from apps.certificates_documents.approvals.services import MAX_NOTE_LENGTH
from apps.certificates_documents.bulk.outcomes import BULK_MAX, FAILED, NOT_FOUND, REFUSED
from apps.certificates_documents.documents.serializers import GeneratedDocumentListSerializer
from apps.certificates_documents.models import DocumentStatus, GeneratedDocument

# A row's new status, or why it did not change; named in `ENUM_NAME_OVERRIDES`.
BULK_OUTCOMES = [
    (DocumentStatus.APPROVED.value, "approved"),
    (DocumentStatus.PENDING_APPROVAL.value, "waiting for its next step"),
    (DocumentStatus.ISSUED.value, "issued"),
    (REFUSED, "refused"),
    (NOT_FOUND, "not found"),
    (FAILED, "failed"),
]


class CertificateApprovalQueueSerializer(GeneratedDocumentListSerializer):
    """A document waiting for the caller, and which of its steps is theirs."""

    current_level = serializers.SerializerMethodField(help_text="1-based level of the open step.")
    level_count = serializers.SerializerMethodField(help_text="How many steps the chain has.")

    class Meta(GeneratedDocumentListSerializer.Meta):
        fields = [*GeneratedDocumentListSerializer.Meta.fields, "current_level", "level_count"]
        read_only_fields = fields

    def get_current_level(self, document: GeneratedDocument) -> int | None:
        step = current_step(document)
        return step.level if step is not None else None

    def get_level_count(self, document: GeneratedDocument) -> int:
        return len(document.approvals.all())


def _level_field() -> serializers.IntegerField:
    return serializers.IntegerField(
        min_value=1,
        help_text="The step the user saw. A document that has moved to another step is a 409.",
    )


class DocumentApproveSerializer(serializers.Serializer):
    level = _level_field()
    note = serializers.CharField(
        max_length=MAX_NOTE_LENGTH, required=False, allow_blank=True, default=""
    )


class DocumentRejectSerializer(serializers.Serializer):
    level = _level_field()
    reason = serializers.CharField(
        max_length=MAX_NOTE_LENGTH,
        help_text="Shown to whoever asked for the document. A rejection is final.",
    )


class DocumentReassignSerializer(serializers.Serializer):
    level = _level_field()
    assignee_user_id = serializers.UUIDField()
    reason = serializers.CharField(
        max_length=MAX_NOTE_LENGTH, required=False, allow_blank=True, default=""
    )


class EligibleApproverSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    name = serializers.CharField(allow_null=True)


class DocumentBulkIdsSerializer(serializers.Serializer):
    ids = serializers.ListField(child=serializers.UUIDField(), min_length=1, max_length=BULK_MAX)

    def validate_ids(self, ids: list[UUID]) -> list[UUID]:
        return list(dict.fromkeys(ids))


class DocumentBulkApproveItemSerializer(serializers.Serializer):
    """One document to approve, with the step the user saw."""

    id = serializers.UUIDField()
    level = _level_field()


class DocumentBulkApproveSerializer(serializers.Serializer):
    # A `ListField`, so the schema keeps `minItems` and `maxItems`.
    items = serializers.ListField(
        child=DocumentBulkApproveItemSerializer(), min_length=1, max_length=BULK_MAX
    )
    note = serializers.CharField(
        max_length=MAX_NOTE_LENGTH, required=False, allow_blank=True, default=""
    )


class DocumentBulkOutcomeSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    outcome = serializers.ChoiceField(choices=BULK_OUTCOMES)
    code = serializers.CharField(allow_null=True)
    message = serializers.CharField(allow_null=True)
