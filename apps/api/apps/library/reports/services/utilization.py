"""Which titles were borrowed in a period, which were not, and loans per student."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from django.db import models
from django.db.models import Count, IntegerField, OuterRef, Q, QuerySet, Subquery, Sum, Value
from django.db.models.functions import Coalesce

from apps.library.models import NOT_HELD_STATUSES
from apps.library.reports.services.scope import ReportResult, ReportScope

TWO_PLACES = Decimal("0.01")


class UtilizationView(models.TextChoices):
    MOST_ISSUED = "most_issued", "Most issued"
    LEAST_ISSUED = "least_issued", "Least issued"
    IDLE = "idle", "Idle"


ISSUED = Q(issues__gt=0)
IN_STOCK = Q(copies_held__gt=0)
IDLE = Q(issues=0) & IN_STOCK

#: Which titles each view lists, and in what order.
VIEWS: dict[str, tuple[Q, tuple[str, ...]]] = {
    UtilizationView.MOST_ISSUED: (ISSUED, ("-issues", "title", "pk")),
    UtilizationView.LEAST_ISSUED: (ISSUED, ("issues", "title", "pk")),
    UtilizationView.IDLE: (IDLE, ("title", "pk")),
}


def utilization_report(scope: ReportScope) -> ReportResult:
    loans = scope.loans().filter(scope.in_period("issued_on"))
    held = scope.copies().exclude(status__in=NOT_HELD_STATUSES)
    # Two subqueries, because joining copies and loans together would multiply both counts.
    titles = scope.titles().annotate(
        issues=_count_per_title(loans, "book_copy__book_title_id"),
        copies_held=_count_per_title(held, "book_title_id"),
    )
    totals = titles.aggregate(
        total_issues=Sum("issues", default=0),
        titles_issued=Count("pk", filter=ISSUED),
        idle_titles=Count("pk", filter=IDLE),
        titles_in_stock=Count("pk", filter=IN_STOCK),
        copies_in_stock=Sum("copies_held", default=0),
    )

    students = scope.active_students()
    active_students = students.count()
    student_issues = loans.filter(library_member__student_id__in=students.values("pk")).count()
    listed, order = VIEWS[scope.filters.view or UtilizationView.MOST_ISSUED]
    return ReportResult(
        rows=titles.filter(listed).select_related("book_category").order_by(*order),
        totals={
            **totals,
            "active_students": active_students,
            "active_student_issues": student_issues,
            "issues_per_active_student": (
                (Decimal(student_issues) / active_students).quantize(TWO_PLACES)
                if active_students
                else None
            ),
        },
    )


def _count_per_title(queryset: QuerySet[Any], title_ref: str) -> Coalesce:
    """How many rows of `queryset` belong to each title; 0 for none."""
    counts = (
        queryset.filter(**{title_ref: OuterRef("pk")})
        .order_by()
        .values(title_ref)
        .annotate(found=Count("pk"))
        .values("found")
    )
    return Coalesce(Subquery(counts), Value(0), output_field=IntegerField())
