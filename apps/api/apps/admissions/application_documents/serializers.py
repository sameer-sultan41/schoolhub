"""Serializers for `/application-documents` (module doc §7.2, §16).

Shape only. The application and file named in an attach body are resolved by the
viewset, the application under the caller's record scope (ADR-0031 decision 3).
"""

from __future__ import annotations

from rest_framework import serializers

from apps.admissions.models import ApplicationDocument, DocumentType


class ApplicationDocumentSerializer(serializers.ModelSerializer):
    application_id = serializers.UUIDField(read_only=True)
    file_id = serializers.UUIDField(read_only=True)
    file_name = serializers.CharField(source="file.original_name", read_only=True)
    mime_type = serializers.CharField(source="file.mime_type", read_only=True)
    size_bytes = serializers.IntegerField(source="file.size_bytes", read_only=True)

    class Meta:
        model = ApplicationDocument
        fields = (
            "id",
            "application_id",
            "document_type",
            "title",
            "file_id",
            "file_name",
            "mime_type",
            "size_bytes",
            "verification_status",
            "verified_by",
            "verified_at",
            "rejection_reason",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields


class AttachDocumentSerializer(serializers.Serializer):
    """`POST /application-documents`: a confirmed upload attached to an application."""

    application_id = serializers.UUIDField()
    document_type = serializers.ChoiceField(choices=DocumentType.choices)
    title = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    file_id = serializers.UUIDField()


class RejectDocumentSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=255)
