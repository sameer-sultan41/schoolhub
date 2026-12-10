"""Serializers for `/admission-decisions` (module doc §16).

Shape only. The application named in a draft is resolved by the viewset under the
caller's record scope (404 outside it, ADR-0031); the rules live in `services/`.
"""

from __future__ import annotations

from rest_framework import serializers

from apps.admissions.models import AdmissionDecision, DecisionOutcome


class AdmissionDecisionSerializer(serializers.ModelSerializer):
    application_id = serializers.UUIDField(read_only=True)
    application_no = serializers.CharField(source="application.application_no", read_only=True)
    applicant_name = serializers.CharField(source="application.applicant_name", read_only=True)
    admission_campaign_id = serializers.UUIDField(
        source="application.admission_campaign_id", read_only=True
    )
    class_id = serializers.UUIDField(source="application.school_class_id", read_only=True)
    enrolled_student_id = serializers.UUIDField(read_only=True, allow_null=True)

    class Meta:
        model = AdmissionDecision
        fields = (
            "id",
            "application_id",
            "application_no",
            "applicant_name",
            "admission_campaign_id",
            "class_id",
            "decision",
            "status",
            "reason",
            "offer_expires_at",
            "offer_confirmed_at",
            "seat_override_reason",
            "waitlist_position",
            "created_by",
            "decided_by",
            "decided_at",
            "enrolled_student_id",
            "enrolled_at",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields


class DraftDecisionSerializer(serializers.Serializer):
    """`POST /admission-decisions`."""

    application_id = serializers.UUIDField()
    decision = serializers.ChoiceField(choices=DecisionOutcome.choices)
    reason = serializers.CharField(allow_blank=True, default="")
    offer_expires_at = serializers.DateTimeField(required=False, allow_null=True, default=None)


class ApproveDecisionSerializer(serializers.Serializer):
    """`POST /admission-decisions/{id}:approve`."""

    seat_override_reason = serializers.CharField(required=False, allow_blank=True, default="")


class ReturnDecisionSerializer(serializers.Serializer):
    """`POST /admission-decisions/{id}:return`."""

    comment = serializers.CharField(allow_blank=True, max_length=2000)
