"""Books out past their due date now, and what every library fine has come to."""

from __future__ import annotations

import datetime
from typing import Any

from django.db.models import Count, DecimalField, OuterRef, Q, QuerySet, Subquery, Sum, Value
from django.db.models.functions import Coalesce

from apps.library.circulation.services import loan_status_filter
from apps.library.fines.services import NO_FINE, with_shown_status
from apps.library.models import LibraryFine, LibraryFineStatus, LoanStatus, ShownFineStatus
from apps.library.reports.services.scope import ReportResult, ReportScope
from apps.student_management.services import with_active_class

#: Days late, first and last included; None is no upper limit.
AGEING_BUCKETS: dict[str, tuple[int, int | None]] = {
    "days_1_7": (1, 7),
    "days_8_30": (8, 30),
    "days_31_plus": (31, None),
}


def ageing_bucket(days_late: int) -> str:
    return next(
        name for name, (_, last) in AGEING_BUCKETS.items() if last is None or days_late <= last
    )


def _due_within(bucket: str, as_of: datetime.date) -> Q:
    """The overdue loans `ageing_bucket` puts in `bucket`."""
    first, last = AGEING_BUCKETS[bucket]
    due = Q(due_on__lte=as_of - datetime.timedelta(days=first))
    if last is not None:
        due &= Q(due_on__gte=as_of - datetime.timedelta(days=last))
    return due


def overdue_loans(scope: ReportScope) -> QuerySet[Any]:
    return scope.loans().filter(loan_status_filter(LoanStatus.OVERDUE, scope.filters.as_of))


def overdue_report(scope: ReportScope) -> ReportResult:
    as_of = scope.filters.as_of
    overdue = overdue_loans(scope)
    ageing = overdue.aggregate(
        overdue_loans=Count("pk"),
        **{name: Count("pk", filter=_due_within(name, as_of)) for name in AGEING_BUCKETS},
    )

    # A subquery, because joining the fines would repeat a loan that has two.
    pending_fines = (
        LibraryFine.objects.alive()
        .filter(book_issue_id=OuterRef("pk"), status=LibraryFineStatus.PENDING)
        .order_by()
        .values("book_issue_id")
        .annotate(total=Sum("amount"))
        .values("total")
    )
    rows = (
        with_active_class(overdue, student_ref="library_member__student_id")
        .annotate(
            pending_fines=Coalesce(
                Subquery(pending_fines),
                Value(NO_FINE),
                output_field=DecimalField(max_digits=12, decimal_places=2),
            )
        )
        .select_related(
            "book_copy__book_title",
            "book_copy__campus",
            "library_member__student",
            "library_member__user",
        )
        .order_by("due_on", "pk")
    )

    fines: dict[str, dict[str, Any]] = {
        status: {"count": 0, "amount": NO_FINE} for status in ShownFineStatus.values
    }
    by_status = (
        with_shown_status(scope.fines())
        .order_by()
        .values("shown_status")
        .annotate(fine_count=Count("pk"), fine_total=Sum("amount"))
    )
    for found in by_status:
        fines[found["shown_status"]] = {
            "count": found["fine_count"],
            "amount": found["fine_total"],
        }

    return ReportResult(
        rows=rows,
        totals={
            "overdue_loans": ageing["overdue_loans"],
            "ageing": {name: ageing[name] for name in AGEING_BUCKETS},
            "fines": fines,
        },
    )
