"""Books issued, returned and lost per month, by member type and class."""

from __future__ import annotations

from collections import defaultdict
from typing import Any

from django.db.models import Count, QuerySet, Sum
from django.db.models.functions import TruncDate, TruncMonth

from apps.library.models import LoanStatus
from apps.library.reports.services.scope import ReportResult, ReportScope
from apps.school_organization.models import Class
from apps.student_management.services import with_active_class
from core.tenancy.context import require_current_tenant_id
from core.tenancy.dates import zone_for

COUNTS = ("issues", "returns", "lost", "renewals_of_issued_loans")


def circulation_report(scope: ReportScope) -> ReportResult:
    loans = scope.loans()
    # No column holds the day a book was lost. A lost loan never changes again, so its last
    # change is that day.
    zone = zone_for(require_current_tenant_id())
    lost = loans.filter(status=LoanStatus.LOST).annotate(
        lost_on=TruncDate("updated_at", tzinfo=zone)
    )
    groups: dict[tuple[Any, ...], dict[str, int]] = defaultdict(lambda: dict.fromkeys(COUNTS, 0))
    for grouped in (
        _by_month(
            loans.filter(scope.in_period("issued_on")),
            "issued_on",
            issues=Count("pk"),
            renewals_of_issued_loans=Sum("renewals_count"),
        ),
        _by_month(
            loans.filter(scope.in_period("returned_on"), status=LoanStatus.RETURNED),
            "returned_on",
            returns=Count("pk"),
        ),
        _by_month(lost.filter(scope.in_period("lost_on")), "lost_on", lost=Count("pk")),
    ):
        for row in grouped:
            group = (
                row.pop("month"),
                row.pop("library_member__member_type"),
                row.pop("active_class_id"),
            )
            groups[group].update(row)

    classes = Class.objects.in_bulk({class_id for _, _, class_id in groups if class_id})
    rows: list[dict[str, Any]] = [
        {
            "month": month,
            "member_type": member_type,
            "class_id": class_id,
            "class_name": classes[class_id].name if class_id else None,
            **counts,
        }
        for (month, member_type, class_id), counts in groups.items()
    ]
    rows.sort(
        key=lambda row: (
            row["month"],
            row["member_type"],
            classes[row["class_id"]].level if row["class_id"] else -1,
            str(row["class_id"]),
        )
    )
    return ReportResult(rows=rows, totals={name: sum(row[name] for row in rows) for name in COUNTS})


def _by_month(loans: QuerySet[Any], date_field: str, **counts: Count | Sum) -> QuerySet[Any]:
    return (
        with_active_class(loans, student_ref="library_member__student_id")
        .annotate(month=TruncMonth(date_field))
        .order_by()
        .values("month", "library_member__member_type", "active_class_id")
        .annotate(**counts)
    )
