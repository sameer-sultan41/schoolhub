"""Shapes of the anonymous admissions API (module doc §16).

Public fields only: no seat counts, owners, statuses or audit columns. The enquiry body is
shape only; which campaign and class it may name is `services.create_public_enquiry`'s rule.
"""

from __future__ import annotations

from rest_framework import serializers

from apps.admissions.models import (
    Application,
    ApplicationStatus,
    DecisionOutcome,
    DocumentType,
    Enquiry,
    InterviewMode,
    VerificationStatus,
)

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


# ---- the applicant's own application -------------------------------------------------------


APPLICATION_WRITE_FIELDS: tuple[str, ...] = (
    "applicant_name",
    "applicant_dob",
    "applicant_gender",
    "guardian_name",
    "guardian_phone",
    "guardian_email",
    "class_id",
    "form_data",
)


# Lengths come from the model; which campaign and class may be named is the service's rule.
class PublicApplicationWriteSerializer(serializers.ModelSerializer):
    """Shape of `PATCH application`; every field optional."""

    class_id = serializers.UUIDField(required=False)
    form_data = serializers.JSONField(required=False)

    class Meta:
        model = Application
        fields = APPLICATION_WRITE_FIELDS


class PublicApplicationCreateSerializer(PublicApplicationWriteSerializer):
    """Shape of `POST applications`: a draft, or a submitted application with `submit`."""

    campaign_id = serializers.UUIDField()
    class_id = serializers.UUIDField()
    submit = serializers.BooleanField(default=False)
    # Honeypot (`request.HONEYPOT_FIELD`): hidden in the form, so a human leaves it empty.
    company_website = serializers.CharField(required=False, allow_blank=True, allow_null=True)

    class Meta:
        model = Application
        fields = ("campaign_id", *APPLICATION_WRITE_FIELDS, "submit", "company_website")


class PublicApplicationIssuedSerializer(serializers.Serializer):
    """`POST applications` → the number, the status and the session token, shown once (D5)."""

    application_no = serializers.CharField()
    status = serializers.ChoiceField(choices=ApplicationStatus.choices)
    token = serializers.CharField(
        help_text="The session token: send it as `X-Application-Token`. Shown only here."
    )


class PublicDocumentSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    document_type = serializers.ChoiceField(choices=DocumentType.choices)
    title = serializers.CharField()
    verification_status = serializers.ChoiceField(choices=VerificationStatus.choices)
    rejection_reason = serializers.CharField()


class PublicInterviewSerializer(serializers.Serializer):
    scheduled_at = serializers.DateTimeField()
    duration_minutes = serializers.IntegerField()
    mode = serializers.ChoiceField(choices=InterviewMode.choices)
    location = serializers.CharField()


class PublicDecisionSerializer(serializers.Serializer):
    outcome = serializers.ChoiceField(choices=DecisionOutcome.choices)
    offer_expires_at = serializers.DateTimeField(allow_null=True)
    offer_confirmed_at = serializers.DateTimeField(allow_null=True)


class PublicApplicationStatusSerializer(serializers.Serializer):
    """The applicant's tracking view: an explicit allow-list, never the staff serializer."""

    application_no = serializers.CharField()
    status = serializers.ChoiceField(choices=ApplicationStatus.choices)
    submitted_at = serializers.DateTimeField(allow_null=True)
    campaign = PublicCampaignClassSerializer()
    # Published as `class` (see `get_fields`), which Python cannot use as an attribute name.
    school_class = PublicCampaignClassSerializer(source="school_class")
    applicant_name = serializers.CharField()
    applicant_dob = serializers.DateField()
    applicant_gender = serializers.CharField()
    guardian_name = serializers.CharField()
    guardian_phone = serializers.CharField()
    guardian_email = serializers.CharField()
    form_data = serializers.JSONField()
    required_documents = serializers.ListField(child=serializers.CharField())
    documents = PublicDocumentSerializer(many=True)
    can_upload = serializers.BooleanField(help_text="Whether this status still takes uploads.")
    next_interview = PublicInterviewSerializer(allow_null=True)
    decision = PublicDecisionSerializer(allow_null=True)

    def get_fields(self):
        fields = super().get_fields()
        fields["class"] = fields.pop("school_class")
        return fields


class PublicWithdrawSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=500)


class PublicRequestLinkSerializer(serializers.Serializer):
    application_no = serializers.CharField(max_length=30)
    guardian_email = serializers.EmailField(max_length=160)


class PublicExchangeLinkSerializer(serializers.Serializer):
    link_token = serializers.CharField(max_length=128)


class PublicSessionTokenSerializer(serializers.Serializer):
    token = serializers.CharField(
        help_text="A fresh session token; the previous one stops working. Shown only here."
    )


class PublicDocumentUploadRequestSerializer(serializers.Serializer):
    """`POST application/documents`: what the browser is about to post to S3 (D6).

    Type and size are checked against the upload purpose's allow-list by `create_upload`,
    the one list; this is shape only.
    """

    document_type = serializers.ChoiceField(choices=DocumentType.choices)
    title = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    original_name = serializers.CharField(max_length=255)
    mime_type = serializers.CharField(max_length=120)
    size_bytes = serializers.IntegerField(min_value=1)


class PublicUploadPolicySerializer(serializers.Serializer):
    """The S3 POST policy: post a multipart form to `url` before `expires_at`."""

    url = serializers.URLField()
    expires_at = serializers.DateTimeField()

    def get_fields(self):
        # Added here: a declared attribute named `fields` would shadow `Serializer.fields`.
        fields = super().get_fields()
        fields["fields"] = serializers.DictField(
            child=serializers.CharField(),
            help_text="Send every field, then the file as the last part of the multipart form.",
        )
        return fields


class PublicDocumentUploadSerializer(serializers.Serializer):
    upload_id = serializers.UUIDField(help_text="Confirm with `documents/{upload_id}:confirm`.")
    upload = PublicUploadPolicySerializer()


class PublicDocumentConfirmedSerializer(serializers.Serializer):
    document_id = serializers.UUIDField()
    document_type = serializers.ChoiceField(choices=DocumentType.choices)
    title = serializers.CharField()
    verification_status = serializers.ChoiceField(choices=VerificationStatus.choices)
