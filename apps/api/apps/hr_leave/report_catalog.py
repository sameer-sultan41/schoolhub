"""The HR and leave reports in the reporting catalog (ADR-0053), and their filter choices.

`staff-history` is left out: it is one person's record, not a report over the school.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from django.db.models import QuerySet

from apps.attendance.models import LeaveAppliesTo, LeaveType
from apps.hr_leave.features import ATTENDANCE_FEATURE, HR_FEATURE
from apps.hr_leave.reports import builders
from apps.hr_leave.reports.serializers import REPORT_ROW_SERIALIZERS
from apps.hr_leave.reports.viewset import REPORT_EXPORT, REPORT_VIEW
from apps.school_organization.models import Department
from apps.staff_management.models import Designation
from core.rbac.models import User
from core.rbac.permissions import effective_permission_keys, scope_queryset
from core.reports import options
from core.reports.registry import registry
from core.reports.tiles import TileContext, TileDefinition, TileValue, tiles
from core.reports.types import Column, FilterSpec, ReportContext, ReportDefinition, ReportRows

# As `views.HrModulesEnabled`: HR runs on attendance's tables.
FEATURES = (HR_FEATURE, ATTENDANCE_FEATURE)

STAFF_FILTERS = (
    FilterSpec("campus", "reference", options="campus"),
    FilterSpec("department", "reference", options="department"),
    FilterSpec("designation", "reference", options="designation"),
)
LEAVE_FILTERS = (*STAFF_FILTERS, FilterSpec("leave_type", "reference", options="staff-leave-type"))

STAFF_COLUMNS = (
    Column("employee_number", "text"),
    Column("staff_name", "text"),
    Column("department_name", "text"),
    Column("designation_name", "text"),
)
CALENDAR_COLUMNS = (
    Column("date_from", "date"),
    Column("date_to", "date"),
    *STAFF_COLUMNS,
    Column("days_out", "decimal"),
    Column("leave_types", "text"),
)


def _departments(user: User, permission: str) -> QuerySet[Any]:
    # As `DepartmentViewSet`: a department without a campus belongs to every campus.
    rows = scope_queryset(
        Department.objects.alive(), user, permission=permission, campus_allows_null=True
    )
    return rows.order_by("name", "pk")


def _designations(user: User, permission: str) -> QuerySet[Any]:
    # As `DesignationViewSet`: one list for the whole school.
    rows = scope_queryset(
        Designation.objects.alive(), user, permission=permission, campus_field=None
    )
    return rows.order_by("name", "pk")


def _staff_leave_types(user: User, permission: str) -> QuerySet[Any]:
    """Every type staff can take. As in `LeaveTypeViewSet`, record scope does not apply."""
    rows = LeaveType.objects.alive().exclude(applies_to=LeaveAppliesTo.STUDENT)
    if permission not in effective_permission_keys(user):
        return rows.none()
    return rows.order_by("name", "pk")


for _name, _reach in (
    ("department", _departments),
    ("designation", _designations),
    ("staff-leave-type", _staff_leave_types),
):
    options.register_queryset(
        _name, _reach, label=lambda row: row.name, search_fields=("name", "code")
    )


def _without_approver_ids(row: dict[str, Any]) -> dict[str, Any]:
    """The approval steps become one line of text, where an id would stay an id."""
    if "approvals" not in row:
        return row
    steps = [
        {name: value for name, value in step.items() if name != "approver_id"}
        for step in row["approvals"]
    ]
    return {**row, "approvals": steps}


def _builder(kind: str, *, view: str = builders.DAILY) -> Callable[[ReportContext], ReportRows]:
    def build(context: ReportContext) -> ReportRows:
        chosen = context.filters
        rows = builders.build_rows(
            kind,
            filters=builders.ReportFilters(
                start_date=chosen["start_date"],
                end_date=chosen["end_date"],
                campus_id=chosen["campus"],
                department_id=chosen["department"],
                designation_id=chosen["designation"],
                leave_type_id=chosen.get("leave_type"),
                view=view,
            ),
            user=context.user,
            permission=context.scope_key,
            limit=context.limit,
        )
        shown = REPORT_ROW_SERIALIZERS[kind]([{**row, "kind": kind} for row in rows], many=True)
        return ReportRows(
            rows=builders.tabular_rows([_without_approver_ids(row) for row in shown.data])
        )

    return build


registry.register(
    ReportDefinition(
        key="hr.leave-balance",
        title=builders.TITLES[builders.LEAVE_BALANCE],
        description="Each person's leave entitlement, days used and days left, by leave type.",
        features=FEATURES,
        view_key=REPORT_VIEW,
        export_key=REPORT_EXPORT,
        filters=LEAVE_FILTERS,
        period="range",
        max_days=builders.MAX_REPORT_RANGE_DAYS,
        columns=(
            *STAFF_COLUMNS,
            Column("leave_type_name", "text"),
            Column("period_start", "date"),
            Column("period_end", "date"),
            Column("entitled_days", "decimal"),
            Column("carried_forward_days", "decimal"),
            Column("adjustment_days", "decimal"),
            Column("used_days", "decimal"),
            Column("pending_days", "decimal"),
            Column("available_days", "decimal"),
            Column("overdrawn", "boolean"),
        ),
        build=_builder(builders.LEAVE_BALANCE),
    )
)

registry.register(
    ReportDefinition(
        key="hr.leave-register",
        title=builders.TITLES[builders.LEAVE_REGISTER],
        description="Every staff leave request in the period, with its status and approvers.",
        features=FEATURES,
        view_key=REPORT_VIEW,
        export_key=REPORT_EXPORT,
        filters=LEAVE_FILTERS,
        period="range",
        max_days=builders.MAX_REPORT_RANGE_DAYS,
        columns=(
            *STAFF_COLUMNS,
            Column("leave_type_name", "text"),
            Column("is_paid", "boolean"),
            Column("start_date", "date"),
            Column("end_date", "date"),
            Column("day_part", "enum"),
            Column("days_count", "decimal"),
            Column("status", "enum"),
            Column("submitted_at", "datetime"),
            Column("decided_at", "datetime"),
            Column("approvals", "text"),
        ),
        build=_builder(builders.LEAVE_REGISTER),
    )
)

registry.register(
    ReportDefinition(
        key="hr.absence-calendar",
        title=builders.TITLES[builders.ABSENCE_CALENDAR],
        description="Who is on approved leave on each working day of the period.",
        features=FEATURES,
        view_key=REPORT_VIEW,
        export_key=REPORT_EXPORT,
        filters=LEAVE_FILTERS,
        period="range",
        max_days=builders.MAX_REPORT_RANGE_DAYS,
        columns=CALENDAR_COLUMNS,
        build=_builder(builders.ABSENCE_CALENDAR),
    )
)

registry.register(
    ReportDefinition(
        key="hr.absence-by-week",
        title="Absence by week",
        description="Days each person is on approved leave in each week, Monday to Sunday.",
        features=FEATURES,
        view_key=REPORT_VIEW,
        export_key=REPORT_EXPORT,
        filters=LEAVE_FILTERS,
        period="range",
        max_days=builders.MAX_REPORT_RANGE_DAYS,
        columns=CALENDAR_COLUMNS,
        build=_builder(builders.ABSENCE_CALENDAR, view=builders.WEEKLY),
    )
)

registry.register(
    ReportDefinition(
        key="hr.attendance-exceptions",
        title=builders.TITLES[builders.ATTENDANCE_EXCEPTIONS],
        description="Staff who came late, left early or were absent without leave.",
        features=FEATURES,
        view_key=REPORT_VIEW,
        export_key=REPORT_EXPORT,
        filters=STAFF_FILTERS,
        period="range",
        max_days=builders.MAX_REPORT_RANGE_DAYS,
        columns=(
            Column("date", "date"),
            *STAFF_COLUMNS,
            Column("exception", "enum"),
            Column("minutes", "integer"),
            Column("check_in_time", "text"),
            Column("check_out_time", "text"),
        ),
        build=_builder(builders.ATTENDANCE_EXCEPTIONS),
    )
)

registry.register(
    ReportDefinition(
        key="hr.lop",
        title=builders.TITLES[builders.LOP],
        description="Days of approved unpaid leave per person, for payroll.",
        features=FEATURES,
        view_key=REPORT_VIEW,
        export_key=REPORT_EXPORT,
        filters=LEAVE_FILTERS,
        period="range",
        max_days=builders.RANGE_LIMITS[builders.LOP],
        columns=(
            Column("employee_number", "text"),
            Column("full_name", "text"),
            Column("unpaid_days", "decimal"),
        ),
        build=_builder(builders.LOP),
    )
)


def _on_leave_today(context: TileContext) -> TileValue:
    count = builders.on_leave_count(
        on_date=context.today, user=context.user, permission=context.view_key
    )
    return {"staff_on_leave": count}


tiles.register(
    TileDefinition(
        key="hr.on-leave-today",
        title="Staff on leave today",
        features=FEATURES,
        view_key=REPORT_VIEW,
        report_key="hr.absence-calendar",
        report_period="today",
        figures=(Column("staff_on_leave", "integer"),),
        value=_on_leave_today,
    )
)
