"""Serializers for `/admission-decisions` (module doc §16).

Shape only. The application named in a draft is resolved by the viewset under the
caller's record scope (404 outside it, ADR-0031); the rules live in `services/`.
"""

from __future__ import annotations

from rest_framework import serializers

from apps.admissions.admission_decisions import actions
from apps.admissions.models import AdmissionDecision, DecisionOutcome
from apps.student_management.models import Gender, Guardian, Relationship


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


class AdmissionDecisionWithActionsSerializer(AdmissionDecisionSerializer):
    """The list and detail rows: the decision plus what the requesting user may do next.

    Not the base serializer's job: the audit trail snapshots that one, and a viewer-specific
    field would put the writer's own view in every entry.
    """

    allowed_actions = serializers.SerializerMethodField()

    class Meta(AdmissionDecisionSerializer.Meta):
        fields = (*AdmissionDecisionSerializer.Meta.fields, "allowed_actions")
        read_only_fields = fields

    def get_allowed_actions(self, decision: AdmissionDecision) -> list[str]:
        user = getattr(self.context.get("request"), "user", None)
        return actions.allowed_actions(decision, viewer_id=getattr(user, "pk", None))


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


class NewGuardianSerializer(serializers.Serializer):
    first_name = serializers.CharField(max_length=100)
    last_name = serializers.CharField(max_length=100)
    phone = serializers.CharField(max_length=32)
    email = serializers.EmailField(max_length=254, required=False, allow_blank=True, default="")


class EnrollApplicantSerializer(serializers.Serializer):
    """`POST /admission-decisions/{id}:enroll` (D11). Ids resolve in the viewset's scope."""

    first_name = serializers.CharField(max_length=100)
    last_name = serializers.CharField(max_length=100)
    gender = serializers.ChoiceField(choices=Gender.choices)
    campus_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    section_id = serializers.UUIDField()
    admission_date = serializers.DateField()
    relationship = serializers.ChoiceField(choices=Relationship.choices)
    guardian_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    new_guardian = NewGuardianSerializer(required=False, allow_null=True, default=None)
    roll_number = serializers.CharField(max_length=16, required=False, allow_blank=True, default="")
    duplicate_override_reason = serializers.CharField(
        max_length=500, required=False, allow_blank=True, default=""
    )
    capacity_override_reason = serializers.CharField(
        max_length=500, required=False, allow_blank=True, default=""
    )

    def validate(self, attrs: dict) -> dict:
        if (attrs["guardian_id"] is None) == (attrs["new_guardian"] is None):
            raise serializers.ValidationError(
                {"guardian_id": "Give either guardian_id or new_guardian, not both or neither."}
            )
        return attrs


class GuardianCandidateSerializer(serializers.Serializer):
    """One guardian whose phone matches the application's (D11); a PII surface, kept small."""

    id = serializers.UUIDField()
    first_name = serializers.CharField()
    last_name = serializers.CharField()
    phone = serializers.CharField()
    email = serializers.SerializerMethodField()
    children_count = serializers.IntegerField()

    def get_email(self, guardian: Guardian) -> str:
        return guardian.email or ""
