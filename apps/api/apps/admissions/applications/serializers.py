"""Serializers for `/applications` (module doc §6, §11, §16).

Shape only: placement, the campaign window and the state machine live in
`services.py`. Foreign keys resolve through the tenant-scoped default manager, so
another school's id is a 400 "does not exist", never a lookup. The token columns
are never serialized (D5).
"""

from __future__ import annotations

from rest_framework import serializers

from apps.admissions.applications.services import clean_form_data
from apps.admissions.models import AdmissionCampaign, Application, ApplicationStatus
from apps.school_organization.models import Campus, Class


class ApplicationSerializer(serializers.ModelSerializer):
    admission_campaign_id = serializers.PrimaryKeyRelatedField(
        queryset=AdmissionCampaign.objects, source="admission_campaign"
    )
    lead_id = serializers.UUIDField(read_only=True)
    class_id = serializers.PrimaryKeyRelatedField(queryset=Class.objects, source="school_class")
    campus_id = serializers.PrimaryKeyRelatedField(
        queryset=Campus.objects, source="campus", allow_null=True, required=False
    )
    form_data = serializers.JSONField(required=False)

    class Meta:
        model = Application
        fields = (
            "id",
            "application_no",
            "admission_campaign_id",
            "lead_id",
            "applicant_name",
            "applicant_dob",
            "applicant_gender",
            "guardian_name",
            "guardian_phone",
            "guardian_email",
            "class_id",
            "campus_id",
            "form_data",
            "submitted_via",
            "status",
            "submitted_at",
            "reviewed_by",
            "review_notes",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "application_no",
            "submitted_via",
            "status",
            "submitted_at",
            "reviewed_by",
            "review_notes",
            "created_at",
            "updated_at",
        )

    def validate(self, attrs: dict) -> dict:
        """Answers are checked against the campaign form; a draft may leave required ones out."""
        if "form_data" in attrs:
            campaign = attrs.get("admission_campaign") or getattr(
                self.instance, "admission_campaign", None
            )
            if campaign is not None:
                is_draft = self.instance is None or self.instance.status == ApplicationStatus.DRAFT
                attrs["form_data"] = clean_form_data(
                    campaign.form_schema, attrs["form_data"], required=not is_draft
                )
        return attrs


class SubmittedApplicationSerializer(serializers.Serializer):
    """`:submit`'s envelope: the application, and same-applicant applications in `meta`."""

    data = ApplicationSerializer()
    meta = serializers.DictField()


class WithdrawApplicationSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=500)


class ReviewApplicationSerializer(serializers.Serializer):
    review_notes = serializers.CharField(required=False, allow_blank=True)


class IssuedTokenSerializer(serializers.Serializer):
    """`:reissue-token` → the raw token, shown once (D5)."""

    token = serializers.CharField(read_only=True)
