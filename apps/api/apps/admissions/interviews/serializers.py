"""Serializers for `/interviews` (module doc §16).

Shape only. The application named in a body is resolved by the viewset under the
caller's record scope (404 outside it, ADR-0031); the interviewer through the
tenant-scoped staff manager, and the service decides whether they may interview.
"""

from __future__ import annotations

from rest_framework import serializers

from apps.admissions.interviews.services import MAX_DURATION_MINUTES, MIN_DURATION_MINUTES
from apps.admissions.models import Interview, InterviewMode, InterviewStatus, Recommendation


class InterviewSerializer(serializers.ModelSerializer):
    application_id = serializers.UUIDField(read_only=True)
    application_no = serializers.CharField(source="application.application_no", read_only=True)
    applicant_name = serializers.CharField(source="application.applicant_name", read_only=True)
    interviewer_id = serializers.UUIDField(read_only=True)
    interviewer_name = serializers.SerializerMethodField()
    rescheduled_from_id = serializers.UUIDField(read_only=True, allow_null=True)

    class Meta:
        model = Interview
        fields = (
            "id",
            "application_id",
            "application_no",
            "applicant_name",
            "scheduled_at",
            "duration_minutes",
            "mode",
            "location",
            "interviewer_id",
            "interviewer_name",
            "status",
            "score",
            "recommendation",
            "remarks",
            "rescheduled_from_id",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields

    def get_interviewer_name(self, interview: Interview) -> str:
        staff = interview.interviewer
        return f"{staff.first_name} {staff.last_name}".strip()


class InterviewWithActionsSerializer(InterviewSerializer):
    """The list and detail rows: the interview plus the writes it still admits."""

    allowed_actions = serializers.SerializerMethodField()

    class Meta(InterviewSerializer.Meta):
        fields = (*InterviewSerializer.Meta.fields, "allowed_actions")
        read_only_fields = fields

    def get_allowed_actions(self, interview: Interview) -> list[str]:
        if interview.status == InterviewStatus.SCHEDULED:
            return ["record_result", "reschedule", "cancel"]
        return []


def _duration(**kwargs) -> serializers.IntegerField:
    return serializers.IntegerField(
        min_value=MIN_DURATION_MINUTES, max_value=MAX_DURATION_MINUTES, **kwargs
    )


class ScheduleInterviewSerializer(serializers.Serializer):
    """`POST /interviews`."""

    application_id = serializers.UUIDField()
    interviewer_id = serializers.UUIDField()
    scheduled_at = serializers.DateTimeField()
    duration_minutes = _duration(default=30)
    mode = serializers.ChoiceField(choices=InterviewMode.choices, default=InterviewMode.IN_PERSON)
    location = serializers.CharField(max_length=160, allow_blank=True, default="")


class RescheduleInterviewSerializer(serializers.Serializer):
    """`POST /interviews/{id}:reschedule`: a new time; anything left out is carried over."""

    scheduled_at = serializers.DateTimeField()
    interviewer_id = serializers.UUIDField(required=False)
    duration_minutes = _duration(required=False)
    mode = serializers.ChoiceField(choices=InterviewMode.choices, required=False)
    location = serializers.CharField(max_length=160, allow_blank=True, required=False)


class RecordResultSerializer(serializers.Serializer):
    """`POST /interviews/{id}:record-result`."""

    status = serializers.ChoiceField(choices=InterviewStatus.choices)
    score = serializers.DecimalField(
        max_digits=5, decimal_places=2, min_value=0, required=False, allow_null=True
    )
    recommendation = serializers.ChoiceField(
        choices=Recommendation.choices, required=False, allow_blank=True
    )
    remarks = serializers.CharField(required=False, allow_blank=True)
