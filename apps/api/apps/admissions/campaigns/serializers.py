"""Serializers for `/admission-campaigns` (module doc §5.1, §6, §16).

Shape only: the dates-in-session and target-class rules live in `services.py`, which
also serves the clone. Foreign keys resolve through the tenant-scoped default
manager, so another school's id is a 400 "does not exist", never a lookup.
"""

from __future__ import annotations

from rest_framework import serializers

from apps.admissions.form_schema import validate_form_schema
from apps.admissions.models import AdmissionCampaign, DocumentType
from apps.school_organization.models import AcademicSession, Campus


class AdmissionCampaignSerializer(serializers.ModelSerializer):
    academic_session_id = serializers.PrimaryKeyRelatedField(
        queryset=AcademicSession.objects, source="academic_session"
    )
    campus_id = serializers.PrimaryKeyRelatedField(
        queryset=Campus.objects, source="campus", allow_null=True, required=False
    )
    target_class_ids = serializers.ListField(
        child=serializers.UUIDField(format="hex_verbose"), required=False
    )
    required_documents = serializers.ListField(child=serializers.CharField(), required=False)
    # Annotated by the viewset's queryset (one subquery for the whole page).
    seats_filled = serializers.IntegerField(read_only=True)

    class Meta:
        model = AdmissionCampaign
        fields = (
            "id",
            "name",
            "academic_session_id",
            "campus_id",
            "target_class_ids",
            "start_date",
            "end_date",
            "seats_target",
            "seats_filled",
            "application_fee",
            "form_schema",
            "required_documents",
            "status",
            "is_published_on_website",
            "description",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "status",
            "is_published_on_website",
            "created_at",
            "updated_at",
        )

    def validate_target_class_ids(self, value: list) -> list[str]:
        return [str(class_id) for class_id in value]

    def validate_required_documents(self, value: list[str]) -> list[str]:
        """Checked as a whole so the error names the field, not `required_documents.0`."""
        if set(value) - set(DocumentType.values):
            raise serializers.ValidationError("Unknown document type.")
        if len(set(value)) != len(value):
            raise serializers.ValidationError("Each document type is listed once.")
        return value

    def validate_form_schema(self, value: dict) -> dict:
        try:
            validate_form_schema(value)
        except serializers.ValidationError as exc:
            # A whole-schema problem is this field's own error, not `form_schema.form_schema`.
            detail = exc.detail
            if isinstance(detail, dict) and set(detail) == {"form_schema"}:
                raise serializers.ValidationError(detail["form_schema"]) from exc
            raise
        return value

    def validate_seats_target(self, value: int | None) -> int | None:
        if value is not None and value < 1:
            raise serializers.ValidationError("A seat target is at least one seat.")
        return value


class CloneCampaignSerializer(serializers.Serializer):
    """`POST /admission-campaigns/{id}:clone` body."""

    academic_session_id = serializers.PrimaryKeyRelatedField(
        queryset=AcademicSession.objects, source="academic_session"
    )
    name = serializers.CharField(max_length=160, required=False)
