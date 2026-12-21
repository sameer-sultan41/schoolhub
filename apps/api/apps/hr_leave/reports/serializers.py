"""`/hr-reports/{kind}`: the query, the export body and one row serializer per kind.

Each row serializer mirrors its builder's dict field for field. `kind` is the discriminator
the view adds; `REPORT_ROW_SERIALIZERS` is the runtime dispatch and
`PolymorphicProxySerializer` in the view only documents it (ADR-0022).
"""

from __future__ import annotations

from rest_framework import serializers

from apps.attendance.models import ApprovalDecision, DayPart, LeaveStatus
from apps.attendance.services import STAFF_EXCEPTION_KINDS
from apps.hr_leave.lop.serializers import LopRowSerializer
from apps.hr_leave.reports import builders
from apps.hr_leave.staff_history.services import KINDS as HISTORY_KINDS
from core.exports import tabular

# Named in ENUM_NAME_OVERRIDES, so their generic field names never take a bare `ViewEnum`.
CALENDAR_VIEW_CHOICES = [(view, view) for view in builders.CALENDAR_VIEWS]
EXCEPTION_CHOICES = [(name, name) for name in STAFF_EXCEPTION_KINDS]
HISTORY_EVENT_CHOICES = [(name, name) for name in HISTORY_KINDS]

# -- query -----------------------------------------------------------------------------------


class HrReportQuerySerializer(serializers.Serializer):
    """§13's filters. The report's `kind` comes from the path, in `context["kind"]`."""

    start_date = serializers.DateField(
        required=False, help_text="Required, except for staff-history."
    )
    end_date = serializers.DateField(
        required=False, help_text="Required, except for staff-history."
    )
    campus = serializers.UUIDField(required=False, help_text="Only staff of this campus.")
    department = serializers.UUIDField(required=False, help_text="Only staff of this department.")
    designation = serializers.UUIDField(
        required=False, help_text="Only staff with this designation."
    )
    leave_type = serializers.UUIDField(
        required=False, help_text="Only this leave type (the leave and LOP kinds)."
    )
    staff = serializers.UUIDField(
        required=False, help_text="staff-history only, and required there: the person."
    )
    view = serializers.ChoiceField(
        choices=CALENDAR_VIEW_CHOICES,
        default=builders.DAILY,
        help_text="absence-calendar only: one row per person per day, or per Monday-Sunday week.",
    )

    def validate(self, attrs: dict) -> dict:
        kind = self.context["kind"]
        start, end = attrs.get("start_date"), attrs.get("end_date")
        if kind == builders.STAFF_HISTORY:
            if attrs.get("staff") is None:
                raise serializers.ValidationError({"staff": "Name the staff member."})
            if (start is None) != (end is None):
                raise serializers.ValidationError(
                    {"end_date": "Give both dates of the range, or neither."}
                )
        else:
            missing = {
                field: "This field is required."
                for field in ("start_date", "end_date")
                if attrs.get(field) is None
            }
            if missing:
                raise serializers.ValidationError(missing)
        if start is not None and end is not None:
            if end < start:
                raise serializers.ValidationError({"end_date": "The range ends before it starts."})
            limit = builders.RANGE_LIMITS.get(kind, builders.MAX_REPORT_RANGE_DAYS)
            if (end - start).days + 1 > limit:
                raise serializers.ValidationError(
                    {"end_date": f"The range may span at most {limit} days."}
                )
        return attrs

    def filters(self) -> builders.ReportFilters:
        data = self.validated_data
        return builders.ReportFilters(
            start_date=data.get("start_date"),
            end_date=data.get("end_date"),
            campus_id=data.get("campus"),
            department_id=data.get("department"),
            designation_id=data.get("designation"),
            leave_type_id=data.get("leave_type"),
            staff_id=data.get("staff"),
            view=data.get("view", builders.DAILY),
        )


class HrReportExportSerializer(HrReportQuerySerializer):
    """`POST /hr-reports/{kind}:export`: the same filters, and the file format."""

    format = serializers.ChoiceField(
        choices=[(key, key) for key in tabular.FORMATS], required=False, default="csv"
    )


# -- AI summary (AI-HRL-03) ------------------------------------------------------------------


class HrReportSummaryRequestSerializer(HrReportQuerySerializer):
    """`POST /hr-reports/{kind}:summarize`: the report's own filters, minus `staff` (the
    staff-history subject: that kind is never summarised, 422 on `kind`)."""

    staff = None


class HrReportSummarySerializer(serializers.Serializer):
    """An AI-generated summary (AI-HRL-03). `ai_generated` is always true: the client labels
    the text "AI-generated" wherever it shows it (ai-governance.md §8)."""

    summary = serializers.CharField(allow_blank=True)
    facts = serializers.DictField(child=serializers.CharField())
    model = serializers.CharField(allow_blank=True)
    prompt_version = serializers.CharField()
    ai_request_id = serializers.UUIDField()
    ai_generated = serializers.BooleanField()


class HrReportSummaryMetaSerializer(serializers.Serializer):
    budget_warning = serializers.BooleanField()


class HrReportSummaryResponseSerializer(serializers.Serializer):
    data = HrReportSummarySerializer()
    meta = HrReportSummaryMetaSerializer()


# -- rows ------------------------------------------------------------------------------------


def _report_kind(kind: str) -> serializers.ChoiceField:
    """The discriminator: a one-value choice, so the schema names each row type's `kind`."""
    return serializers.ChoiceField(choices=[(kind, kind)], read_only=True)


def _days() -> serializers.DecimalField:
    return serializers.DecimalField(max_digits=6, decimal_places=1, read_only=True)


class _StaffColumnsSerializer(serializers.Serializer):
    staff_id = serializers.UUIDField(read_only=True)
    employee_number = serializers.CharField(read_only=True)
    staff_name = serializers.CharField(read_only=True)
    department_name = serializers.CharField(read_only=True, allow_null=True)
    designation_name = serializers.CharField(read_only=True, allow_null=True)


class LeaveBalanceReportRowSerializer(_StaffColumnsSerializer):
    kind = _report_kind(builders.LEAVE_BALANCE)
    balance_id = serializers.UUIDField(read_only=True)
    leave_type_id = serializers.UUIDField(read_only=True)
    leave_type_name = serializers.CharField(read_only=True)
    period_start = serializers.DateField(read_only=True)
    period_end = serializers.DateField(read_only=True)
    entitled_days = _days()
    carried_forward_days = _days()
    adjustment_days = _days()
    used_days = _days()
    pending_days = _days()
    available_days = _days()
    overdrawn = serializers.BooleanField(
        read_only=True, help_text="Used and held days exceed the entitlement and carry."
    )


class LeaveRegisterApprovalSerializer(serializers.Serializer):
    level = serializers.IntegerField(read_only=True)
    decision = serializers.ChoiceField(choices=ApprovalDecision.choices, read_only=True)
    approver_id = serializers.UUIDField(read_only=True, allow_null=True)
    approver_name = serializers.CharField(read_only=True, allow_null=True)
    decided_at = serializers.DateTimeField(read_only=True, allow_null=True)


class LeaveRegisterReportRowSerializer(_StaffColumnsSerializer):
    kind = _report_kind(builders.LEAVE_REGISTER)
    leave_request_id = serializers.UUIDField(read_only=True)
    leave_type_id = serializers.UUIDField(read_only=True)
    leave_type_name = serializers.CharField(read_only=True)
    is_paid = serializers.BooleanField(read_only=True)
    start_date = serializers.DateField(read_only=True)
    end_date = serializers.DateField(read_only=True)
    day_part = serializers.ChoiceField(choices=DayPart.choices, read_only=True)
    days_count = _days()
    status = serializers.ChoiceField(choices=LeaveStatus.choices, read_only=True)
    submitted_at = serializers.DateTimeField(read_only=True)
    decided_at = serializers.DateTimeField(read_only=True, allow_null=True)
    approvals = LeaveRegisterApprovalSerializer(many=True, read_only=True)


class AbsenceCalendarReportRowSerializer(_StaffColumnsSerializer):
    kind = _report_kind(builders.ABSENCE_CALENDAR)
    date_from = serializers.DateField(read_only=True, help_text="The day, or the week's Monday.")
    date_to = serializers.DateField(read_only=True, help_text="The day, or the week's Sunday.")
    days_out = _days()
    leave_types = serializers.CharField(read_only=True, help_text="Comma-separated type names.")


class AttendanceExceptionReportRowSerializer(_StaffColumnsSerializer):
    kind = _report_kind(builders.ATTENDANCE_EXCEPTIONS)
    date = serializers.DateField(read_only=True)
    exception = serializers.ChoiceField(choices=EXCEPTION_CHOICES, read_only=True)
    minutes = serializers.IntegerField(
        read_only=True, allow_null=True, help_text="Minutes late or early; null for an absence."
    )
    check_in_time = serializers.TimeField(read_only=True, allow_null=True)
    check_out_time = serializers.TimeField(read_only=True, allow_null=True)


class LopReportRowSerializer(LopRowSerializer):
    kind = _report_kind(builders.LOP)


class StaffHistoryReportRowSerializer(serializers.Serializer):
    kind = _report_kind(builders.STAFF_HISTORY)
    date = serializers.DateField(read_only=True)
    event = serializers.ChoiceField(choices=HISTORY_EVENT_CHOICES, read_only=True)
    detail = serializers.JSONField(
        read_only=True,
        help_text="The event's detail, typed per event in `GET /staff/{id}/history`.",
    )


REPORT_ROW_SERIALIZERS: dict[str, type[serializers.Serializer]] = {
    builders.LEAVE_BALANCE: LeaveBalanceReportRowSerializer,
    builders.LEAVE_REGISTER: LeaveRegisterReportRowSerializer,
    builders.ABSENCE_CALENDAR: AbsenceCalendarReportRowSerializer,
    builders.ATTENDANCE_EXCEPTIONS: AttendanceExceptionReportRowSerializer,
    builders.LOP: LopReportRowSerializer,
    builders.STAFF_HISTORY: StaffHistoryReportRowSerializer,
}
