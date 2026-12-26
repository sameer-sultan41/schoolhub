"""Serializer for the staff-qualifications resource.

Shape validation lives here; rules that need to look at other rows live in
``staff_qualifications.services`` and are invoked from ``validate_*``, so the
same rule applies whether the write arrives from the API or the bulk
importer — mirrors the root ``apps.staff_management.serializers`` layering.

Foreign keys are exposed with their ``_id`` suffix to match the column names
in docs/05-database/entities/people.md and the filter names in the module doc
§16.
"""

from __future__ import annotations

from rest_framework import serializers

from apps.staff_management import uploads
from apps.staff_management.models import StaffQualification
from apps.staff_management.serializers import READ_ONLY_FIELDS, VerifyRequestSerializer, _fk
from apps.staff_management.staff_qualifications.services import assert_year_not_future
from core.files.models import File
from core.files.services import assert_file_usable


class StaffQualificationSerializer(serializers.ModelSerializer):
    staff_id = serializers.UUIDField(read_only=True)
    document_file_id = _fk(File, source="document_file", required=False, allow_null=True)

    class Meta:
        model = StaffQualification
        fields = (
            "id",
            "staff_id",
            "qualification_type",
            "title",
            "institution",
            "field_of_study",
            "year_awarded",
            "grade",
            "document_file_id",
            "verification_status",
            "verified_by",
            "verified_at",
            "created_at",
            "updated_at",
        )
        # Never taken from a body: `:verify` sets them, and an edit that changes a decided
        # record clears them (ADR-0069).
        read_only_fields = (
            *READ_ONLY_FIELDS,
            "verification_status",
            "verified_by",
            "verified_at",
        )

    def validate_year_awarded(self, value: int | None) -> int | None:
        if value is not None:
            assert_year_not_future(value)
        return value

    def validate_document_file_id(self, value: File | None) -> File | None:
        # The file already attached may have been uploaded by someone else, and re-sending it
        # changes nothing. Any other must be the caller's own upload (lesson L142).
        attached = self.instance.document_file_id if self.instance else None
        if value is not None and value.pk != attached:
            assert_file_usable(
                file=value,
                purpose=uploads.STAFF_QUALIFICATION.key,
                uploaded_by=self.context["request"].user.pk,
                field="document_file_id",
            )
        return value


class QualificationVerifySerializer(VerifyRequestSerializer):
    updated_at = serializers.DateTimeField(
        help_text="The record's `updated_at` as the user saw it; 409 when it changed since."
    )
