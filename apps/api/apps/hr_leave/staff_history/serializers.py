"""`GET /staff/{id}/history`: one serializer per event kind, each `{kind, date, detail}`.

Each mirrors `services.timeline`'s dict for its kind, field for field. `EVENT_SERIALIZERS` is
the runtime dispatch; `PolymorphicProxySerializer` in the view only documents it (ADR-0022).
"""

from __future__ import annotations

from rest_framework import serializers

from apps.staff_management.models import EmploymentStatus, QualificationType

# -- details -------------------------------------------------------------------------------


class JoinedDetailSerializer(serializers.Serializer):
    employee_number = serializers.CharField()


class ChangeDetailSerializer(serializers.Serializer):
    """A designation or department change, as the staff record's audit row holds it."""

    from_id = serializers.UUIDField(allow_null=True)
    from_name = serializers.CharField(allow_null=True)
    to_id = serializers.UUIDField(allow_null=True)
    to_name = serializers.CharField(allow_null=True)
    changed_by = serializers.UUIDField(allow_null=True, help_text="users(id) of the editor.")


class QualificationDetailSerializer(serializers.Serializer):
    qualification_id = serializers.UUIDField()
    title = serializers.CharField()
    qualification_type = serializers.ChoiceField(choices=QualificationType.choices)
    institution = serializers.CharField(allow_null=True)
    year_awarded = serializers.IntegerField(allow_null=True)


class DocumentDetailSerializer(serializers.Serializer):
    document_id = serializers.UUIDField()
    title = serializers.CharField()
    document_type = serializers.CharField()
    expires_at = serializers.DateField(allow_null=True)


class LeaveDetailSerializer(serializers.Serializer):
    leave_request_id = serializers.UUIDField()
    leave_type_id = serializers.UUIDField()
    leave_type_name = serializers.CharField()
    start_date = serializers.DateField()
    end_date = serializers.DateField()
    days_count = serializers.DecimalField(max_digits=5, decimal_places=1)


class AttendanceMonthDetailSerializer(serializers.Serializer):
    """Days per staff attendance status in the month that starts on the event's `date`."""

    present = serializers.IntegerField()
    absent = serializers.IntegerField()
    late = serializers.IntegerField()
    half_day = serializers.IntegerField()
    on_leave = serializers.IntegerField()
    holiday = serializers.IntegerField()


class ExitedDetailSerializer(serializers.Serializer):
    reason = serializers.CharField(allow_null=True)
    employment_status = serializers.ChoiceField(choices=EmploymentStatus.choices)


# -- events --------------------------------------------------------------------------------


class StaffJoinedEventSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["joined"])
    date = serializers.DateField()
    detail = JoinedDetailSerializer()


class StaffDesignationChangedEventSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["designation_changed"])
    date = serializers.DateField()
    detail = ChangeDetailSerializer()


class StaffDepartmentChangedEventSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["department_changed"])
    date = serializers.DateField()
    detail = ChangeDetailSerializer()


class StaffQualificationAddedEventSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["qualification_added"])
    date = serializers.DateField()
    detail = QualificationDetailSerializer()


class StaffDocumentAddedEventSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["document_added"])
    date = serializers.DateField()
    detail = DocumentDetailSerializer()


class StaffLeaveApprovedEventSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["leave_approved"])
    date = serializers.DateField()
    detail = LeaveDetailSerializer()


class StaffAttendanceMonthEventSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["attendance_month"])
    date = serializers.DateField(help_text="The first day of the month.")
    detail = AttendanceMonthDetailSerializer()


class StaffExitedEventSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["exited"])
    date = serializers.DateField()
    detail = ExitedDetailSerializer()


# The runtime dispatch, by `kind`. Explicitly typed so mypy keeps `.data` on an instance.
EVENT_SERIALIZERS: dict[str, type[serializers.Serializer]] = {
    "joined": StaffJoinedEventSerializer,
    "designation_changed": StaffDesignationChangedEventSerializer,
    "department_changed": StaffDepartmentChangedEventSerializer,
    "qualification_added": StaffQualificationAddedEventSerializer,
    "document_added": StaffDocumentAddedEventSerializer,
    "leave_approved": StaffLeaveApprovedEventSerializer,
    "attendance_month": StaffAttendanceMonthEventSerializer,
    "exited": StaffExitedEventSerializer,
}
