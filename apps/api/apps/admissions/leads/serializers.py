"""Serializers for `/leads` (module doc §5.3, §6, §16).

Shape only: stage rules, owner checks and conversion live in `services.py`. Foreign keys
resolve through the tenant-scoped default manager, so another school's id is a 400
"does not exist", never a lookup.
"""

from __future__ import annotations

from rest_framework import serializers

from apps.admissions.models import AdmissionCampaign, Application, Lead
from apps.school_organization.models import Class


class LeadSerializer(serializers.ModelSerializer):
    enquiry_id = serializers.UUIDField(read_only=True)
    admission_campaign_id = serializers.PrimaryKeyRelatedField(
        queryset=AdmissionCampaign.objects,
        source="admission_campaign",
        allow_null=True,
        required=False,
    )
    class_id = serializers.PrimaryKeyRelatedField(
        queryset=Class.objects, source="school_class", allow_null=True, required=False
    )

    class Meta:
        model = Lead
        fields = (
            "id",
            "enquiry_id",
            "admission_campaign_id",
            "guardian_name",
            "phone",
            "email",
            "student_name",
            "student_dob",
            "class_id",
            "stage",
            "lost_reason",
            "assigned_to",
            "lead_score",
            "score_factors",
            "last_contact_at",
            "next_follow_up_at",
            "follow_up_reminded_at",
            "notes",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "lead_score",
            "score_factors",
            "follow_up_reminded_at",
            "created_at",
            "updated_at",
        )


class ConvertLeadSerializer(serializers.Serializer):
    """`POST /leads/{id}:convert` body. The date of birth and class fill the lead's gaps."""

    admission_campaign_id = serializers.PrimaryKeyRelatedField(
        queryset=AdmissionCampaign.objects, source="admission_campaign"
    )
    applicant_dob = serializers.DateField(required=False)
    class_id = serializers.PrimaryKeyRelatedField(
        queryset=Class.objects, source="school_class", required=False
    )


class ConvertedApplicationSerializer(serializers.ModelSerializer):
    """The draft application `:convert` creates; the full application resource is PR C's."""

    admission_campaign_id = serializers.UUIDField(read_only=True)
    lead_id = serializers.UUIDField(read_only=True)
    class_id = serializers.UUIDField(source="school_class_id", read_only=True)

    class Meta:
        model = Application
        fields = (
            "id",
            "application_no",
            "admission_campaign_id",
            "lead_id",
            "applicant_name",
            "class_id",
            "status",
            "submitted_via",
            "created_at",
        )
        read_only_fields = fields


class LeadImportRequestSerializer(serializers.Serializer):
    """`POST /leads:import` (multipart): the file rides in the job payload (as students')."""

    file = serializers.FileField()
