"""Shapes of the anonymous admissions API (module doc §16).

Public fields only: no seat counts, owners, statuses or audit columns. The enquiry body is
shape only; which campaign and class it may name is `services.create_public_enquiry`'s rule.
"""

from __future__ import annotations

from rest_framework import serializers

from apps.admissions.models import Enquiry

MESSAGE_MAX = 2000


class PublicCampaignClassSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    name = serializers.CharField()


class PublicAdmissionCampaignSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    name = serializers.CharField()
    description = serializers.CharField()
    start_date = serializers.DateField()
    end_date = serializers.DateField()
    application_fee = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        allow_null=True,
        help_text="Information only; applying is free until fees are wired (D1).",
    )
    form_schema = serializers.JSONField()
    required_documents = serializers.ListField(child=serializers.CharField())
    classes = PublicCampaignClassSerializer(
        many=True, help_text="Classes the campaign admits into; empty means any class."
    )


# Lengths come from the model; `message` is capped here because its column is unbounded.
class PublicEnquirySerializer(serializers.ModelSerializer):
    admission_campaign_id = serializers.UUIDField(required=False, allow_null=True)
    class_id = serializers.UUIDField(required=False, allow_null=True)
    # Honeypot (`request.HONEYPOT_FIELD`): hidden in the form, so a human leaves it empty.
    company_website = serializers.CharField(required=False, allow_blank=True, allow_null=True)

    class Meta:
        model = Enquiry
        fields = (
            "admission_campaign_id",
            "class_id",
            "enquirer_name",
            "phone",
            "email",
            "child_name",
            "child_dob",
            "message",
            "company_website",
        )
        extra_kwargs = {"message": {"max_length": MESSAGE_MAX}}


class PublicReceivedSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=["received"])
