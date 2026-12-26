"""The dashboard summary's wire shape (§16). Read-only: the portal writes nothing."""

from __future__ import annotations

from rest_framework import serializers

from apps.attendance.models import AttendanceStatus
from apps.transport.models import RouteShift
from apps.transport.services import FamilyRideState


class PortalStudentSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    first_name = serializers.CharField()
    last_name = serializers.CharField()
    admission_number = serializers.CharField()
    class_name = serializers.CharField(allow_null=True)
    section_name = serializers.CharField(allow_null=True)


class AttendanceCardSerializer(serializers.Serializer):
    # The day's derived status; null when nothing is marked today.
    today = serializers.ChoiceField(choices=AttendanceStatus.choices, allow_null=True)
    # Null when the month has no counted day yet.
    month_percentage = serializers.DecimalField(max_digits=4, decimal_places=1, allow_null=True)
    month_present_days = serializers.IntegerField()
    month_counted_days = serializers.IntegerField()


class FeesCardSerializer(serializers.Serializer):
    outstanding_total = serializers.DecimalField(max_digits=12, decimal_places=2)
    outstanding_count = serializers.IntegerField()
    next_due_date = serializers.DateField(allow_null=True)


class LatestResultCardSerializer(serializers.Serializer):
    exam_name = serializers.CharField()
    percentage = serializers.DecimalField(max_digits=5, decimal_places=2)
    grade = serializers.CharField(allow_null=True)
    published_at = serializers.DateTimeField()


class PortalRideSerializer(serializers.Serializer):
    """One ride or request. No phone number, decision note or requester reaches a family."""

    id = serializers.UUIDField()
    state = serializers.ChoiceField(choices=FamilyRideState.choices)
    replaces_current = serializers.BooleanField(
        help_text="A request to replace a ride under way that runs on until the decision."
    )
    route_name = serializers.CharField()
    route_shift = serializers.ChoiceField(choices=RouteShift.choices)
    route_running = serializers.BooleanField(
        help_text="False: the school has switched the route off, so no vehicle or driver is named."
    )
    pickup_stop_name = serializers.CharField()
    pickup_time = serializers.TimeField(allow_null=True)
    drop_stop_name = serializers.CharField()
    drop_time = serializers.TimeField(allow_null=True)
    vehicle_registration_no = serializers.CharField(
        allow_null=True,
        help_text="Null: no vehicle in service, the route is off, or it is only a request.",
    )
    driver_name = serializers.CharField(
        allow_null=True,
        help_text="Null: no licensed driver, the route is off, or it is only a request.",
    )
    monthly_fee = serializers.DecimalField(
        max_digits=12, decimal_places=2, allow_null=True, help_text="Null: no fee is set."
    )
    start_date = serializers.DateField(help_text="For a request, the first day asked for.")
    end_date = serializers.DateField(
        allow_null=True, help_text="The last day. Null: until the session ends."
    )


class TransportCardSerializer(serializers.Serializer):
    # Empty when the child has no ride and no request.
    rides = PortalRideSerializer(many=True)


class PortalChildSerializer(serializers.Serializer):
    student = PortalStudentSerializer()
    # Each card is null when its module is off or the caller lacks its key.
    attendance = AttendanceCardSerializer(allow_null=True)
    fees = FeesCardSerializer(allow_null=True)
    latest_result = LatestResultCardSerializer(allow_null=True)
    transport = TransportCardSerializer(allow_null=True)


class PortalModulesSerializer(serializers.Serializer):
    attendance = serializers.BooleanField()
    fees = serializers.BooleanField()
    examinations = serializers.BooleanField()
    communication = serializers.BooleanField()
    timetable = serializers.BooleanField()
    transport = serializers.BooleanField()
    library = serializers.BooleanField()
    certificates = serializers.BooleanField()


class PortalDashboardSerializer(serializers.Serializer):
    # The school's local date the summary was built for; "this month" is this date's month.
    as_of = serializers.DateField()
    children = PortalChildSerializer(many=True)
    unread_notifications = serializers.IntegerField()
    unread_threads = serializers.IntegerField(allow_null=True)
    modules = PortalModulesSerializer()
