"""Attendance's reports and lesson periods in the reporting catalog (ADR-0053)."""

from __future__ import annotations

from collections.abc import Callable
from decimal import Decimal
from typing import Any

from django.db.models import QuerySet
from rest_framework import serializers

from apps.attendance import reports
from apps.attendance.serializers import AttendanceReportQuerySerializer
from apps.attendance.tasks import build_report_rows, reported_student_attendance
from apps.attendance.views import FEATURE
from apps.timetable.models import Period
from core.api.exceptions import DomainRuleViolation
from core.rbac.models import User
from core.rbac.permissions import scope_queryset
from core.reports import options
from core.reports.registry import registry
from core.reports.types import (
    ChartSpec,
    Column,
    FilterSpec,
    ReportContext,
    ReportDefinition,
    ReportRows,
)

FEATURES = (FEATURE,)
REPORT_VIEW_KEY = "attendance.report.view"
REPORT_EXPORT_KEY = "attendance.report.export"

SECTION = FilterSpec("section", "reference", options="section")
STUDENT = (
    Column("admission_number", "text"),
    Column("first_name", "text"),
    Column("last_name", "text"),
)
DAY_COUNTS = (
    Column("present_days", "integer"),
    Column("counted_days", "integer"),
    Column("absent_days", "integer"),
    Column("late_days", "integer"),
    Column("leave_days", "integer"),
    Column("attendance_rate", "percent"),
)

# The endpoint's own field, so both accept the same thresholds.
_THRESHOLD = AttendanceReportQuerySerializer().fields["threshold"]


def _lesson_periods(user: User, permission: str) -> QuerySet[Any]:
    # As `/periods` scopes them, except that the bell schedule belongs to every teacher.
    rows = scope_queryset(
        # Attendance is never marked in a break.
        Period.objects.alive().filter(is_break=False),
        user,
        permission=permission,
        campus_allows_null=True,
        assigned_filter=lambda rows, user: rows,
    )
    return rows.select_related("campus").order_by("sequence", "name", "pk")


def _lesson_period_label(period: Period) -> str:
    return period.name if period.campus is None else f"{period.name} ({period.campus.name})"


options.register_queryset(
    "lesson-period",
    _lesson_periods,
    label=_lesson_period_label,
    search_fields=("name", "campus__name"),
)


def _threshold(value: Decimal | None) -> Decimal | None:
    """The cutoff as the endpoint takes it; None is the report's default."""
    if value is None:
        return None
    try:
        # Without its trailing zeros, which the field would count as decimal places.
        checked: Decimal = _THRESHOLD.run_validation(value.normalize())
    except serializers.ValidationError:
        raise DomainRuleViolation(
            {"filters.threshold": "Enter a percentage from 0 to 100, with one decimal at most."}
        ) from None
    return checked


def _builder(kind: str) -> Callable[[ReportContext], ReportRows]:
    def build(context: ReportContext) -> ReportRows:
        chosen = context.filters
        as_of = chosen.get("as_of")
        rows = build_report_rows(
            kind=kind,
            user=context.user,
            permission=context.scope_key,
            start_date=chosen.get("start_date", as_of),
            end_date=chosen.get("end_date", as_of),
            section_id=chosen.get("section"),
            period_id=chosen.get("lesson_period"),
            threshold=_threshold(chosen.get("threshold")),
            limit=context.limit,
        )
        return ReportRows(rows=rows)

    return build


def _class_summary(context: ReportContext) -> ReportRows:
    chosen = context.filters
    marked = reported_student_attendance(context.user, permission=context.scope_key)
    if chosen["campus"] is not None:
        marked = marked.filter(section__campus_id=chosen["campus"])
    if chosen["class"] is not None:
        marked = marked.filter(section__school_class_id=chosen["class"])
    rows = reports.class_summary(
        marked,
        start_date=chosen["start_date"],
        end_date=chosen["end_date"],
        limit=context.limit,
    )
    return ReportRows(rows=rows)


registry.register(
    ReportDefinition(
        key="attendance.daily-register",
        title="Daily attendance register",
        description="Each student's attendance on one day, or in one lesson period of it.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(SECTION, FilterSpec("lesson_period", "reference", options="lesson-period")),
        period="as_of",
        columns=(
            Column("section_name", "text"),
            *STUDENT,
            Column("period_name", "text"),
            Column("status", "enum"),
            # A time of day: no column kind is one.
            Column("check_in_time", "text"),
            Column("late_minutes", "integer"),
            Column("remarks", "text"),
        ),
        build=_builder("daily-register"),
    )
)

registry.register(
    ReportDefinition(
        key="attendance.student-summary",
        title="Student attendance summary",
        description="Each student's days present, absent, late and on leave, with their rate.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(SECTION,),
        period="range",
        columns=(*STUDENT, *DAY_COUNTS),
        build=_builder("student-summary"),
    )
)

registry.register(
    ReportDefinition(
        key="attendance.class-summary",
        title="Attendance by class",
        description="Days present, absent and late in each class, with the class's rate.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(
            FilterSpec("campus", "reference", options="campus"),
            FilterSpec("class", "reference", options="class"),
        ),
        period="range",
        columns=(
            Column("class_name", "text"),
            Column("present_days", "integer"),
            Column("absent_days", "integer"),
            Column("late_days", "integer"),
            Column("attendance_rate", "percent"),
        ),
        chart=ChartSpec("bar", "class_name", ("attendance_rate",)),
        compare_on="class_name",
        build=_class_summary,
    )
)

registry.register(
    ReportDefinition(
        key="attendance.defaulters",
        title="Attendance defaulters",
        description=(
            "Students whose attendance rate is below a percentage, "
            f"{reports.DEFAULT_DEFAULTER_THRESHOLD} when none is given."
        ),
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(SECTION, FilterSpec("threshold", "decimal")),
        period="range",
        columns=(*STUDENT, *DAY_COUNTS),
        build=_builder("defaulters"),
    )
)

registry.register(
    ReportDefinition(
        key="attendance.student-late-arrivals",
        title="Student late arrivals",
        description="How often each student was late and by how many minutes, most often first.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(SECTION,),
        period="range",
        columns=(
            *STUDENT,
            Column("late_count", "integer"),
            Column("total_late_minutes", "integer"),
            Column("average_late_minutes", "decimal"),
        ),
        build=_builder("student-late-arrivals"),
    )
)

registry.register(
    ReportDefinition(
        key="attendance.staff-punctuality",
        title="Staff attendance and punctuality",
        description="Each staff member's working days, absences and late minutes.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(),
        period="range",
        columns=(
            Column("employee_number", "text"),
            Column("first_name", "text"),
            Column("last_name", "text"),
            Column("working_days", "integer"),
            Column("present_days", "integer"),
            Column("absent_days", "integer"),
            Column("leave_days", "integer"),
            Column("late_count", "integer"),
            Column("total_late_minutes", "integer"),
            Column("total_early_departure_minutes", "integer"),
        ),
        build=_builder("staff-punctuality"),
    )
)

registry.register(
    ReportDefinition(
        key="attendance.leave",
        title="Student leave",
        description="Student leave requests that overlap the period, whatever their status.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(),
        period="range",
        columns=(
            Column("first_name", "text"),
            Column("last_name", "text"),
            Column("leave_type_name", "text"),
            Column("start_date", "date"),
            Column("end_date", "date"),
            Column("day_part", "enum"),
            Column("days_count", "decimal"),
            Column("status", "enum"),
        ),
        build=_builder("leave"),
    )
)
