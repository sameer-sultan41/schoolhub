"""The examination reports, and the exams they are about, in the reporting catalog (ADR-0053)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from django.db.models import Q, QuerySet

from apps.examinations.models import Exam, Result
from apps.examinations.services import RESULT_VIEW_KEY, build_report_rows
from apps.examinations.views import FEATURE
from core.rbac.models import User
from core.rbac.permissions import RbacUser, scope_queryset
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
RESULT_EXPORT_KEY = "exams.result.export"

EXAM = FilterSpec("exam", "reference", required=True, options="exam")


def _assigned_exams(rows: QuerySet[Any], user: RbacUser) -> QuerySet[Any]:
    """The exams a teacher teaches a paper in, and any with a result they may read.

    The first covers an exam with no results yet, the second one from an earlier session.
    """
    taught = Exam.filter_assigned_to_user(rows, user)
    results = Result.filter_assigned_to_user(Result.objects.alive(), user)
    return rows.filter(Q(pk__in=taught.values("pk")) | Q(pk__in=results.values("exam_id")))


def _exams(user: User, permission: str) -> QuerySet[Any]:
    # As `/exams` scopes them, but under the report's key: not every reader of results
    # holds `exams.exam.view`.
    rows = scope_queryset(
        Exam.objects.alive(),
        user,
        permission=permission,
        campus_field=None,
        assigned_filter=_assigned_exams,
    )
    return rows.select_related("academic_session").order_by("-starts_on", "name", "pk")


options.register_queryset(
    "exam",
    _exams,
    # The same exam name repeats every session.
    label=lambda row: f"{row.name} ({row.academic_session.name})",
    search_fields=("name", "academic_session__name"),
)


def _builder(kind: str) -> Callable[[ReportContext], ReportRows]:
    def build(context: ReportContext) -> ReportRows:
        rows = build_report_rows(
            kind=kind,
            exam_id=context.filters.get("exam"),
            user=context.user,
            permission=context.scope_key,
            limit=context.limit,
        )
        return ReportRows(rows=rows)

    return build


registry.register(
    ReportDefinition(
        key="exams.result-register",
        title="Result register",
        description="Every student's result in one exam, by rank, published or not.",
        features=FEATURES,
        view_key=RESULT_VIEW_KEY,
        export_key=RESULT_EXPORT_KEY,
        filters=(EXAM,),
        period="none",
        columns=(
            Column("rank_in_section", "integer"),
            Column("rank_in_class", "integer"),
            Column("admission_number", "text"),
            Column("first_name", "text"),
            Column("last_name", "text"),
            Column("section_name", "text"),
            Column("total_obtained_marks", "decimal"),
            Column("total_max_marks", "decimal"),
            Column("percentage", "percent"),
            Column("grade", "text"),
            Column("gpa", "decimal"),
            Column("outcome", "enum"),
            Column("status", "enum"),
        ),
        build=_builder("result-register"),
    )
)

registry.register(
    ReportDefinition(
        key="exams.pass-fail-analysis",
        title="Pass and fail analysis",
        description="How many students of each section passed one exam, and their average.",
        features=FEATURES,
        view_key=RESULT_VIEW_KEY,
        export_key=RESULT_EXPORT_KEY,
        filters=(EXAM,),
        period="none",
        columns=(
            Column("section_name", "text"),
            Column("students", "integer"),
            Column("sat", "integer"),
            Column("passed", "integer"),
            Column("failed", "integer"),
            Column("absent", "integer"),
            Column("withheld", "integer"),
            Column("average_percentage", "percent"),
            Column("highest_percentage", "percent"),
            Column("lowest_percentage", "percent"),
            Column("pass_rate", "percent"),
        ),
        build=_builder("pass-fail-analysis"),
    )
)

registry.register(
    ReportDefinition(
        key="exams.subject-performance",
        title="Subject performance",
        description="The average, highest and lowest marks per paper of one exam, with practicals.",
        features=FEATURES,
        view_key=RESULT_VIEW_KEY,
        export_key=RESULT_EXPORT_KEY,
        filters=(EXAM,),
        period="none",
        columns=(
            Column("subject_name", "text"),
            Column("class_name", "text"),
            Column("max_marks", "decimal"),
            Column("theory_pass_marks", "decimal"),
            Column("students", "integer"),
            Column("average_marks", "decimal"),
            Column("highest_marks", "decimal"),
            Column("lowest_marks", "decimal"),
            Column("passed", "integer"),
            Column("pass_rate", "percent"),
        ),
        build=_builder("subject-performance"),
    )
)

registry.register(
    ReportDefinition(
        key="exams.marks-entry-status",
        title="Marks entry status",
        description="How many marks of each paper are in draft, submitted and locked.",
        features=FEATURES,
        view_key=RESULT_VIEW_KEY,
        export_key=RESULT_EXPORT_KEY,
        filters=(EXAM,),
        period="none",
        columns=(
            Column("subject_name", "text"),
            Column("class_name", "text"),
            Column("entered", "integer"),
            Column("draft", "integer"),
            Column("submitted", "integer"),
            Column("locked", "integer"),
            Column("absent", "integer"),
            Column("exempt", "integer"),
            Column("locked_at", "datetime"),
        ),
        build=_builder("marks-entry-status"),
    )
)

registry.register(
    ReportDefinition(
        key="exams.grade-distribution",
        title="Grade distribution",
        description="How many students got each grade in one exam.",
        features=FEATURES,
        view_key=RESULT_VIEW_KEY,
        export_key=RESULT_EXPORT_KEY,
        filters=(EXAM,),
        period="none",
        columns=(
            Column("grade", "text"),
            Column("min_percent", "percent"),
            Column("max_percent", "percent"),
            Column("is_passing", "boolean"),
            Column("students", "integer"),
        ),
        chart=ChartSpec("bar", "grade", ("students",)),
        build=_builder("grade-distribution"),
    )
)

registry.register(
    ReportDefinition(
        key="exams.question-bank-usage",
        title="Question bank usage",
        description="The questions of each bank by difficulty, and how often they are used.",
        features=FEATURES,
        view_key=RESULT_VIEW_KEY,
        export_key=RESULT_EXPORT_KEY,
        filters=(),
        period="none",
        columns=(
            Column("bank_name", "text"),
            Column("subject_name", "text"),
            Column("difficulty", "enum"),
            Column("questions", "integer"),
            Column("approved", "integer"),
            Column("total_uses", "integer"),
            Column("average_uses", "decimal"),
        ),
        build=_builder("question-bank-usage"),
    )
)
