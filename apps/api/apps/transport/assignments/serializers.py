"""Serializers for student transport assignments."""

from __future__ import annotations

import datetime
import uuid

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.school_organization.models import AcademicSession
from apps.transport.assignments.services import BULK_ASSIGN_MAX, BulkResult, Refusal
from apps.transport.assignments.session_copy import CopyCheck
from apps.transport.fields import AliveRowField, ReachableRowField
from apps.transport.models import Route, RouteShift, StudentTransportAssignment
from apps.transport.scope import ASSIGNMENT_ASSIGN, reachable_routes

NOTE_MAX_LENGTH = 300
LATER_SESSION = "Choose a session that starts after the one the riders are copied from."


class TransportAssignmentSerializer(serializers.ModelSerializer):
    """A ride with the names a manifest or a family needs. `drop_*` falls back to the pickup
    stop, so a reader never has to."""

    student_name = serializers.SerializerMethodField()
    admission_number = serializers.CharField(source="student.admission_number", read_only=True)
    route_name = serializers.CharField(source="route.name", read_only=True)
    route_shift = serializers.ChoiceField(
        source="route.shift", choices=RouteShift.choices, read_only=True
    )
    pickup_stop_name = serializers.CharField(source="pickup_stop.name", read_only=True)
    pickup_time = serializers.TimeField(
        source="pickup_stop.pickup_time", read_only=True, allow_null=True
    )
    drop_stop_name = serializers.SerializerMethodField()
    drop_time = serializers.SerializerMethodField()
    decision_note = serializers.SerializerMethodField(
        help_text="Blank for a family, and for a driver or attendant."
    )
    created_by = serializers.SerializerMethodField(
        help_text="Who asked, and so may not decide it. Null where `decision_note` is blank."
    )

    class Meta:
        model = StudentTransportAssignment
        fields = (
            "id",
            "student_id",
            "student_name",
            "admission_number",
            "route_id",
            "route_name",
            "route_shift",
            "pickup_stop_id",
            "pickup_stop_name",
            "pickup_time",
            "drop_stop_id",
            "drop_stop_name",
            "drop_time",
            "academic_session_id",
            "start_date",
            "end_date",
            "status",
            "replaces_id",
            "activated_at",
            "decided_at",
            "decision_note",
            "created_by",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields

    def _shows_decision(self, ride: StudentTransportAssignment) -> bool:
        # `narrow_assignments` marks each row it lists; a row it did not mark stays hidden.
        return bool(self.context.get("shows_decision") or getattr(ride, "is_managed", False))

    def get_student_name(self, ride: StudentTransportAssignment) -> str:
        return f"{ride.student.first_name} {ride.student.last_name}".strip()

    def get_drop_stop_name(self, ride: StudentTransportAssignment) -> str:
        return (ride.drop_stop or ride.pickup_stop).name

    def get_drop_time(self, ride: StudentTransportAssignment) -> datetime.time | None:
        return (ride.drop_stop or ride.pickup_stop).drop_time

    def get_decision_note(self, ride: StudentTransportAssignment) -> str:
        return ride.decision_note if self._shows_decision(ride) else ""

    def get_created_by(self, ride: StudentTransportAssignment) -> uuid.UUID | None:
        return ride.created_by if self._shows_decision(ride) else None


@extend_schema_field(OpenApiTypes.UUID)
class AssignableRouteField(ReachableRowField):
    model = Route

    def reachable(self, user):
        return reachable_routes(user, ASSIGNMENT_ASSIGN)


class AssignTransportSerializer(serializers.Serializer):
    route_id = AssignableRouteField(source="route")
    pickup_stop_id = serializers.UUIDField()
    drop_stop_id = serializers.UUIDField(
        required=False, allow_null=True, default=None, help_text="Null: the pickup stop."
    )
    academic_session_id = AliveRowField(source="academic_session", queryset=AcademicSession.objects)
    start_date = serializers.DateField()
    replace = serializers.BooleanField(
        default=False, help_text="End the current ride the day before this one starts."
    )

    def placement(self) -> dict:
        """The keyword arguments the assign services share."""
        data = self.validated_data
        return {
            "route_id": data["route"].pk,
            "pickup_stop_id": data["pickup_stop_id"],
            "drop_stop_id": data["drop_stop_id"],
            "academic_session_id": data["academic_session"].pk,
            "start_date": data["start_date"],
            "replace": data["replace"],
        }


class BulkAssignTransportSerializer(AssignTransportSerializer):
    student_ids = serializers.ListField(
        child=serializers.UUIDField(), min_length=1, max_length=BULK_ASSIGN_MAX
    )


class BulkAssignOutcomeSerializer(serializers.Serializer):
    student_id = serializers.UUIDField()
    outcome = serializers.ChoiceField(choices=BulkResult.choices)
    code = serializers.ChoiceField(choices=Refusal.choices, allow_null=True)
    message = serializers.CharField(allow_null=True)
    assignment_id = serializers.UUIDField(
        source="assignment.pk", allow_null=True, default=None, read_only=True
    )


class BulkAssignResultSerializer(serializers.Serializer):
    results = BulkAssignOutcomeSerializer(many=True)


class CopyRidersQuerySerializer(serializers.Serializer):
    route_id = AssignableRouteField(source="route")
    source_session_id = AliveRowField(
        source="source_session",
        queryset=AcademicSession.objects,
        help_text="Whose riders to copy: those still riding on its last day. It may be over.",
    )
    academic_session_id = AliveRowField(
        source="academic_session",
        queryset=AcademicSession.objects,
        help_text="The session to copy them to.",
    )
    start_date = serializers.DateField(
        required=False,
        help_text="The first day of the new rides. Left out: the session's first day, or today "
        "if that is later.",
    )

    def validate(self, attrs: dict) -> dict:
        if attrs["academic_session"].start_date <= attrs["source_session"].start_date:
            raise serializers.ValidationError({"academic_session_id": LATER_SESSION})
        return attrs


class CopyRidersSerializer(CopyRidersQuerySerializer):
    start_date = serializers.DateField()
    student_ids = serializers.ListField(
        child=serializers.UUIDField(), min_length=1, max_length=BULK_ASSIGN_MAX
    )


class CopyRiderCheckSerializer(serializers.Serializer):
    student_id = serializers.UUIDField(source="ride.student_id")
    student_name = serializers.SerializerMethodField()
    admission_number = serializers.CharField(source="ride.student.admission_number")
    pickup_stop_name = serializers.CharField(source="ride.pickup_stop.name")
    drop_stop_name = serializers.SerializerMethodField()
    check = serializers.ChoiceField(choices=CopyCheck.choices)
    code = serializers.ChoiceField(choices=Refusal.choices, allow_null=True)
    message = serializers.CharField(allow_null=True)

    def get_student_name(self, row) -> str:
        return f"{row.ride.student.first_name} {row.ride.student.last_name}".strip()

    def get_drop_stop_name(self, row) -> str:
        return (row.ride.drop_stop or row.ride.pickup_stop).name


class CopyRidersPreviewSerializer(serializers.Serializer):
    start_date = serializers.DateField()
    session_start_date = serializers.DateField(
        help_text="The new session's first day. Days ridden before `start_date` are not charged."
    )
    seats_left = serializers.IntegerField(
        allow_null=True,
        help_text="Free on the busiest day from the start date. Null: no vehicle, so no limit.",
    )
    unreachable_riders = serializers.IntegerField(
        help_text="Riders not listed because the caller may not assign them."
    )
    riders = CopyRiderCheckSerializer(many=True)


class EndAssignmentSerializer(serializers.Serializer):
    end_date = serializers.DateField(help_text="The last day ridden.")


class DecideAssignmentSerializer(serializers.Serializer):
    note = serializers.CharField(
        max_length=NOTE_MAX_LENGTH, required=False, allow_blank=True, default=""
    )
