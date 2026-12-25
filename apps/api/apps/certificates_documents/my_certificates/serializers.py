"""Serializers for `/my-certificates`: what a student or guardian may know about a document."""

from __future__ import annotations

import datetime

from django.utils import timezone
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.certificates_documents.documents.services import MAX_PURPOSE_LENGTH
from apps.certificates_documents.merge.catalog import DOCUMENT_PURPOSE
from apps.certificates_documents.merge.resolve import MAX_MANUAL_LENGTH, requester_fields
from apps.certificates_documents.models import (
    CertificateStatus,
    DocumentStatus,
    DocumentTemplate,
    GeneratedDocument,
    TemplateCategory,
)
from apps.certificates_documents.my_certificates.services import downloadable_file


class MyCertificateSerializer(serializers.ModelSerializer):
    """Leaves out the printed values, who prepared it and who approved it."""

    template_id = serializers.UUIDField(source="document_template_id", read_only=True)
    template_name = serializers.CharField(source="document_template.name", read_only=True)
    category = serializers.ChoiceField(
        source="document_template.category", choices=TemplateCategory.choices, read_only=True
    )
    student_id = serializers.UUIDField(read_only=True)
    student_name = serializers.CharField(source="student.full_name", read_only=True)
    purpose = serializers.SerializerMethodField(
        help_text=(
            "The purpose of the caller's own request, as the office last saved it; blank on any "
            "other certificate."
        )
    )
    issued_on = serializers.SerializerMethodField(
        help_text="The issue date in the school's time zone; null until it is issued."
    )
    can_download = serializers.SerializerMethodField()
    is_revoked = serializers.SerializerMethodField()

    class Meta:
        model = GeneratedDocument
        fields = [
            "id",
            "template_id",
            "template_name",
            "category",
            "student_id",
            "student_name",
            "purpose",
            "status",
            "rejection_reason",
            "cancel_reason",
            "can_download",
            "is_revoked",
            "issued_on",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields
        extra_kwargs = {
            "cancel_reason": {"help_text": "What the office wrote when it cancelled the request."}
        }

    def get_purpose(self, document: GeneratedDocument) -> str:
        # An issued certificate reaches the whole family, but its purpose is free text: another
        # guardian's reason, or a note of the office. The office is told that the requester reads
        # what it writes on a request.
        is_own = (
            document.requested_in_portal and document.created_by == self.context["request"].user.pk
        )
        return document.purpose if is_own else ""

    def get_issued_on(self, document: GeneratedDocument) -> datetime.date | None:
        if document.status != DocumentStatus.ISSUED:
            return None
        certificate = getattr(document, "issued_certificate", None)
        if certificate is None:
            return None
        return timezone.localdate(certificate.issued_at, document.document_template.tenant.zone)

    def get_can_download(self, document: GeneratedDocument) -> bool:
        return downloadable_file(document) is not None

    def get_is_revoked(self, document: GeneratedDocument) -> bool:
        # Only an issued document has a certificate, so the others cost no query.
        if document.status != DocumentStatus.ISSUED:
            return False
        certificate = getattr(document, "issued_certificate", None)
        return certificate is not None and certificate.status == CertificateStatus.REVOKED


class MyCertificateCreateSerializer(serializers.Serializer):
    student_id = serializers.UUIDField()
    template_id = serializers.UUIDField()
    purpose = serializers.CharField(
        max_length=MAX_PURPOSE_LENGTH, required=False, allow_blank=True, default=""
    )
    manual = serializers.DictField(
        child=serializers.CharField(max_length=MAX_MANUAL_LENGTH, allow_blank=True),
        required=False,
        help_text="Values of the fields the option lists, by key, such as manual.address.",
    )


class RequesterFieldSerializer(serializers.Serializer):
    key = serializers.CharField()
    label = serializers.CharField()
    required = serializers.BooleanField()


class MyCertificateOptionSerializer(serializers.ModelSerializer):
    """One certificate that can be asked for, with the fields the requester fills in."""

    fields_to_fill = serializers.SerializerMethodField()
    purpose_required = serializers.SerializerMethodField()

    class Meta:
        model = DocumentTemplate
        fields = ["id", "name", "category", "locale", "fields_to_fill", "purpose_required"]
        read_only_fields = fields

    @extend_schema_field(RequesterFieldSerializer(many=True))
    def get_fields_to_fill(self, template: DocumentTemplate) -> list[dict]:
        return [
            {
                "key": field["key"],
                "label": field.get("label") or field["key"],
                "required": field.get("required", True),
            }
            for field in requester_fields(template)
        ]

    def get_purpose_required(self, template: DocumentTemplate) -> bool:
        return any(
            field["key"] == DOCUMENT_PURPOSE and field.get("required", True)
            for field in template.merge_fields
        )


class MyCertificateOptionsQuerySerializer(serializers.Serializer):
    student = serializers.UUIDField(help_text="The caller's own record, or their child's.")
