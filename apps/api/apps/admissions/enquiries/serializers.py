"""Serializers for `/enquiries` (module doc §5.2, §11, §16).

Shape only: status rules, duplicate detection and conversion live in `services.py`.
Foreign keys resolve through the tenant-scoped default manager, so another school's id
is a 400 "does not exist", never a lookup; a campaign also through the caller's record
scope (`campaigns.reach`).
"""

from __future__ import annotations

from rest_framework import serializers

from apps.admissions.campaigns.reach import ScopedCampaignSerializer
from apps.admissions.models import AdmissionCampaign, Enquiry
from apps.school_organization.models import Class


class EnquirySerializer(ScopedCampaignSerializer, serializers.ModelSerializer):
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
        model = Enquiry
        fields = (
            "id",
            "admission_campaign_id",
            "source",
            "enquirer_name",
            "phone",
            "email",
            "child_name",
            "child_dob",
            "class_id",
            "message",
            "status",
            "closed_reason",
            "handled_by",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")


class MergeEnquirySerializer(serializers.Serializer):
    """`POST /enquiries/{id}:merge` body: the duplicate to fold into this enquiry.

    The view resolves `drop_id` through its own record-scoped queryset (ADR-0031).
    """

    drop_id = serializers.UUIDField()


class ConvertEnquirySerializer(serializers.Serializer):
    """`POST /enquiries/{id}:convert-to-lead` body; both default from the enquiry."""

    assigned_to = serializers.UUIDField(required=False, allow_null=True)
    student_name = serializers.CharField(max_length=160, required=False)
