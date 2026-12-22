"""Serializers for `/leads` (module doc §5.3, §6, §16).

Shape only: stage rules, owner checks and conversion live in `services.py`. Foreign keys
resolve through the tenant-scoped default manager, so another school's id is a 400
"does not exist", never a lookup; a campaign also through the caller's record scope
(`campaigns.reach`).
"""

from __future__ import annotations

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.admissions.campaigns.reach import ScopedCampaignSerializer
from apps.admissions.leads.services import is_follow_up_due
from apps.admissions.models import AdmissionCampaign, Application, Lead
from apps.school_organization.models import Campus, Class


# The lead as the audit trail records it. LeadSerializer adds the clock-derived flag, which
# would put a change nobody made in an append-only row. A comment, not a docstring:
# drf-spectacular would publish a docstring on the subclass.
class LeadAuditSerializer(ScopedCampaignSerializer, serializers.ModelSerializer):
    enquiry_id = serializers.UUIDField(read_only=True)
    # Narrowed per request to the campaigns the caller reaches (`campaigns.reach`).
    admission_campaign_id = serializers.PrimaryKeyRelatedField(
        queryset=AdmissionCampaign.objects.none(),
        source="admission_campaign",
        allow_null=True,
        required=False,
    )
    class_id = serializers.PrimaryKeyRelatedField(
        queryset=Class.objects, source="school_class", allow_null=True, required=False
    )

    class Meta:
        model = Lead
        fields: tuple[str, ...] = (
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


class LeadSerializer(LeadAuditSerializer):
    is_follow_up_due = serializers.SerializerMethodField()

    class Meta(LeadAuditSerializer.Meta):
        # Before `notes`, so the OpenAPI property order stays as published.
        _at = LeadAuditSerializer.Meta.fields.index("notes")
        fields = (
            *LeadAuditSerializer.Meta.fields[:_at],
            "is_follow_up_due",
            *LeadAuditSerializer.Meta.fields[_at:],
        )

    @extend_schema_field(serializers.BooleanField())
    def get_is_follow_up_due(self, lead: Lead) -> bool:
        return is_follow_up_due(lead)


class ConvertLeadSerializer(serializers.Serializer):
    """`POST /leads/{id}:convert` body. The date of birth and class fill the lead's gaps."""

    # Resolved by the view through the caller's record scope: out of reach is a 404.
    admission_campaign_id = serializers.UUIDField()
    applicant_dob = serializers.DateField(required=False)
    class_id = serializers.PrimaryKeyRelatedField(
        queryset=Class.objects, source="school_class", required=False
    )
    # Places the application on a campus of a school-wide campaign; must be in the caller's
    # reach (the view checks it). A campus campaign's own campus always wins.
    campus_id = serializers.PrimaryKeyRelatedField(
        queryset=Campus.objects, source="campus", required=False
    )


class ConvertedApplicationSerializer(serializers.ModelSerializer):
    """The draft application `:convert` creates; the full application resource is PR C's."""

    admission_campaign_id = serializers.UUIDField(read_only=True)
    lead_id = serializers.UUIDField(read_only=True)
    class_id = serializers.UUIDField(source="school_class_id", read_only=True)
    campus_id = serializers.UUIDField(read_only=True, allow_null=True)

    class Meta:
        model = Application
        fields = (
            "id",
            "application_no",
            "admission_campaign_id",
            "lead_id",
            "applicant_name",
            "class_id",
            "campus_id",
            "status",
            "submitted_via",
            "created_at",
        )
        read_only_fields = fields


class LeadImportRequestSerializer(serializers.Serializer):
    """`POST /leads:import` (multipart): the file rides in the job payload (as students')."""

    file = serializers.FileField()
