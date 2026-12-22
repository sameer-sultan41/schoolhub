"""Serializers for `/applications` (module doc §6, §11, §16).

Shape only: placement, the campaign window and the state machine live in
`services.py`. The campaign resolves through the caller's record-scoped campaigns,
which the view passes in, so a campaign the caller cannot read (another campus's,
another school's) is a 404 (ADR-0031). Class and campus resolve through the
tenant-scoped default manager (400 "does not exist"); the view then refuses a campus
that is deleted or outside the caller's reach. The token columns are never
serialized (D5).
"""

from __future__ import annotations

from rest_framework import serializers
from rest_framework.exceptions import NotFound

from apps.admissions.applications import actions
from apps.admissions.applications.services import clean_form_data, is_complete
from apps.admissions.models import AdmissionCampaign, Application, ApplicationStatus
from apps.school_organization.models import Campus, Class


class ApplicationSerializer(serializers.ModelSerializer):
    admission_campaign_id = serializers.UUIDField()
    lead_id = serializers.UUIDField(read_only=True)
    class_id = serializers.PrimaryKeyRelatedField(queryset=Class.objects, source="school_class")
    campus_id = serializers.PrimaryKeyRelatedField(
        queryset=Campus.objects, source="campus", allow_null=True, required=False
    )
    form_data = serializers.JSONField(required=False)

    class Meta:
        model = Application
        fields: tuple[str, ...] = (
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

    def _campaign(self, campaign_id) -> AdmissionCampaign:
        if self.instance is not None:
            if campaign_id is not None and campaign_id != self.instance.admission_campaign_id:
                raise serializers.ValidationError(
                    {"admission_campaign_id": "An application cannot move to another campaign."}
                )
            return self.instance.admission_campaign
        campaign = self.context["campaigns"]().filter(pk=campaign_id).first()
        if campaign is None:
            raise NotFound("Campaign not found.")
        return campaign

    def validate(self, attrs: dict) -> dict:
        """Resolve the campaign; check answers against its form (a draft may leave some out)."""
        campaign = self._campaign(attrs.pop("admission_campaign_id", None))
        if self.instance is None:
            attrs["admission_campaign"] = campaign
        if "form_data" in attrs:
            is_draft = self.instance is None or self.instance.status == ApplicationStatus.DRAFT
            attrs["form_data"] = clean_form_data(
                campaign.form_schema, attrs["form_data"], required=not is_draft
            )
        return attrs


class ApplicationDetailSerializer(ApplicationSerializer):
    """`GET /applications/{id}`: the row plus what the page may offer, computed server-side.

    Not on the list: `missing` reads the documents, so it costs a query per row.
    """

    allowed_actions = serializers.SerializerMethodField()
    missing = serializers.SerializerMethodField()
    submit_requires_override = serializers.SerializerMethodField()

    class Meta(ApplicationSerializer.Meta):
        fields = (
            *ApplicationSerializer.Meta.fields,
            "allowed_actions",
            "missing",
            "submit_requires_override",
        )

    def get_allowed_actions(self, application: Application) -> list[str]:
        return actions.allowed_actions(application)

    def get_missing(self, application: Application) -> list[str]:
        """What a decision still needs: `<field>`, `form_data.<key>` or `documents.<type>`."""
        return is_complete(application)[1]

    def get_submit_requires_override(self, application: Application) -> bool:
        on = self.context["request"].tenant.local_date()
        return actions.submit_requires_override(application, on=on)


class SubmittedApplicationSerializer(serializers.Serializer):
    """`:submit`'s envelope: the application, and same-applicant applications in `meta`."""

    data = ApplicationSerializer()
    meta = serializers.DictField()


class SubmitApplicationSerializer(serializers.Serializer):
    """`:submit`'s body: the reason for a late override, required when one applies."""

    override_reason = serializers.CharField(max_length=500, required=False, allow_blank=True)


class WithdrawApplicationSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=500)


class ReviewApplicationSerializer(serializers.Serializer):
    review_notes = serializers.CharField(required=False, allow_blank=True)


class IssuedTokenSerializer(serializers.Serializer):
    """`:reissue-token` → the raw token and the link that carries it, shown once (D5)."""

    token = serializers.CharField(read_only=True)
    tracking_url = serializers.URLField(read_only=True)
