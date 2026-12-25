"""Serializers for `/generated-documents`."""

from __future__ import annotations

import uuid

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.certificates_documents.approvals.steps import was_closed
from apps.certificates_documents.documents.services import MAX_PURPOSE_LENGTH
from apps.certificates_documents.merge.resolve import MAX_MANUAL_LENGTH, missing_fields
from apps.certificates_documents.models import (
    CertificateApproval,
    GeneratedDocument,
    TemplateCategory,
)
from core.api.serializers import UserNamesListSerializer, UserNamesModelSerializer

MAX_CANCEL_REASON_LENGTH = 1000


class CertificateApprovalSerializer(UserNamesModelSerializer):
    """One step of the chain: who it waits for, and its decision."""

    approver_name = serializers.SerializerMethodField()
    assignee_name = serializers.SerializerMethodField()
    is_closed = serializers.SerializerMethodField(
        help_text=(
            "True when a rejection or a cancellation ended the step before anybody decided it. "
            "False on a step skipped because nobody could decide it."
        )
    )

    class Meta:
        model = CertificateApproval
        list_serializer_class = UserNamesListSerializer
        fields = [
            "id",
            "level",
            "step_kind",
            "assignee_role_id",
            "assignee_user_id",
            "assignee_name",
            "approver_id",
            "approver_name",
            "decision",
            "decided_at",
            "note",
            "is_closed",
        ]
        read_only_fields = fields

    def get_is_closed(self, step: CertificateApproval) -> bool:
        return was_closed(step)

    def user_ids(self, instance: CertificateApproval) -> list[uuid.UUID | None]:
        return [instance.approver_id, instance.assignee_user_id]

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_approver_name(self, step: CertificateApproval) -> str | None:
        return self.user_name(step.approver_id)

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_assignee_name(self, step: CertificateApproval) -> str | None:
        return self.user_name(step.assignee_user_id)


class GeneratedDocumentSerializer(serializers.ModelSerializer):
    """One document. The queryset joins its template, student and staff member."""

    document_template_id = serializers.UUIDField(read_only=True)
    template_name = serializers.CharField(source="document_template.name", read_only=True)
    template_code = serializers.CharField(source="document_template.code", read_only=True)
    category = serializers.ChoiceField(
        source="document_template.category", choices=TemplateCategory.choices, read_only=True
    )
    student_id = serializers.UUIDField(read_only=True, allow_null=True)
    staff_id = serializers.UUIDField(read_only=True, allow_null=True)
    subject_name = serializers.SerializerMethodField(
        help_text="Blank for a document about neither a student nor a staff member."
    )
    merge_data = serializers.DictField(
        child=serializers.CharField(),
        read_only=True,
        help_text="The value of each merge field. The document's date is set when it is issued.",
    )
    approvals = CertificateApprovalSerializer(
        many=True, read_only=True, help_text="The approval steps in order; none on a draft."
    )

    missing_fields = serializers.SerializerMethodField(
        help_text="Keys of the required fields that are still blank, as on a new portal request."
    )

    class Meta:
        model = GeneratedDocument
        fields = [
            "id",
            "document_template_id",
            "template_name",
            "template_code",
            "category",
            "subject_type",
            "student_id",
            "staff_id",
            "subject_name",
            "purpose",
            "status",
            "requested_in_portal",
            "missing_fields",
            "rejection_reason",
            "cancel_reason",
            "merge_data",
            "preparer_ids",
            "approvals",
            "approved_by",
            "approved_at",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields

    def get_subject_name(self, document: GeneratedDocument) -> str:
        subject = document.student or document.staff
        return subject.full_name if subject else ""

    def get_missing_fields(self, document: GeneratedDocument) -> list[str]:
        return list(missing_fields(document.document_template, document.merge_data))


class GeneratedDocumentListSerializer(GeneratedDocumentSerializer):
    """A list row: no printed values, which hold personal details, and no approval steps."""

    class Meta(GeneratedDocumentSerializer.Meta):
        fields = [
            field
            for field in GeneratedDocumentSerializer.Meta.fields
            if field not in ("merge_data", "preparer_ids", "approvals")
        ]
        read_only_fields = fields

    merge_data = None


class _TypedValuesSerializer(serializers.Serializer):
    purpose = serializers.CharField(max_length=MAX_PURPOSE_LENGTH, required=False, allow_blank=True)
    manual = serializers.DictField(
        child=serializers.CharField(max_length=MAX_MANUAL_LENGTH, allow_blank=True),
        required=False,
        help_text="Values of the template's manual fields, by key, such as manual.conduct.",
    )


class GeneratedDocumentCreateSerializer(_TypedValuesSerializer):
    """`student_id` for a student template, `staff_id` for a staff one, neither for any other."""

    document_template_id = serializers.UUIDField()
    student_id = serializers.UUIDField(required=False, allow_null=True)
    staff_id = serializers.UUIDField(required=False, allow_null=True)


class GeneratedDocumentUpdateSerializer(_TypedValuesSerializer):
    """`manual` changes only the fields it names; a blank value clears one."""


class GeneratedDocumentCancelSerializer(serializers.Serializer):
    reason = serializers.CharField(
        max_length=MAX_CANCEL_REASON_LENGTH,
        required=False,
        allow_blank=True,
        default="",
        help_text=(
            "Required once the document was sent for approval, and for a portal request that "
            "someone other than its requester cancels, whose family sees it."
        ),
    )
