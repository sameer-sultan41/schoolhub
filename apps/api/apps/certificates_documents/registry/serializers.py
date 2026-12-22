"""Serializers for `/issued-certificates` and for issuing a document."""

from __future__ import annotations

import uuid

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.certificates_documents.documents.serializers import MAX_CANCEL_REASON_LENGTH
from apps.certificates_documents.models import IssuedCertificate
from apps.certificates_documents.registry.verification import verification_url
from core.api.serializers import UserNamesListSerializer, UserNamesModelSerializer


class IssuedCertificateSerializer(UserNamesModelSerializer):
    """One registry row, for staff. The queryset joins its document and academic session.

    Who revoked it and why is left out: that needs `certificates.revocation.view`.
    """

    document_id = serializers.UUIDField(source="generated_document_id", read_only=True)
    student_id = serializers.UUIDField(read_only=True, allow_null=True)
    staff_id = serializers.UUIDField(read_only=True, allow_null=True)
    academic_session_id = serializers.UUIDField(read_only=True, allow_null=True)
    academic_session_name = serializers.CharField(
        source="academic_session.name", read_only=True, default=None, allow_null=True
    )
    original_certificate_id = serializers.UUIDField(read_only=True, allow_null=True)
    verification_url = serializers.SerializerMethodField()
    approved_by_id = serializers.UUIDField(source="approved_by", read_only=True, allow_null=True)
    approved_by_name = serializers.SerializerMethodField()
    has_pdf = serializers.SerializerMethodField()

    class Meta:
        model = IssuedCertificate
        list_serializer_class = UserNamesListSerializer
        fields = [
            "id",
            "document_id",
            "certificate_type",
            "template_code",
            "student_id",
            "staff_id",
            "holder_name",
            "academic_session_id",
            "academic_session_name",
            "one_per_session",
            "serial_number",
            "verification_url",
            "issued_at",
            "approved_by_id",
            "approved_by_name",
            "auto_approved",
            "expires_at",
            "is_duplicate",
            "original_certificate_id",
            "status",
            "revoked_at",
            "has_pdf",
        ]
        read_only_fields = fields

    def user_ids(self, instance: IssuedCertificate) -> list[uuid.UUID | None]:
        return [instance.approved_by]

    def get_verification_url(self, certificate: IssuedCertificate) -> str:
        return verification_url(certificate)

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_approved_by_name(self, certificate: IssuedCertificate) -> str | None:
        return self.user_name(certificate.approved_by)

    def get_has_pdf(self, certificate: IssuedCertificate) -> bool:
        return certificate.generated_document.file_id is not None


class CertificateRenderAcceptedSerializer(serializers.Serializer):
    """202: the certificate exists, and `GET /jobs/{job_id}` follows its PDF."""

    job_id = serializers.UUIDField()
    status = serializers.CharField()
    certificate = IssuedCertificateSerializer()


class CertificateDownloadSerializer(serializers.Serializer):
    download_url = serializers.URLField()


class CertificateRevokeSerializer(serializers.Serializer):
    reason = serializers.CharField(
        max_length=MAX_CANCEL_REASON_LENGTH,
        required=False,
        allow_blank=True,
        default="",
        help_text="Required. Shown only to holders of `certificates.revocation.view`.",
    )


class CertificateIssueSerializer(serializers.Serializer):
    expires_at = serializers.DateTimeField(required=False, allow_null=True, default=None)
