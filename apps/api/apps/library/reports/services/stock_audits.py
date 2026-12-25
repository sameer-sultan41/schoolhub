"""The result of each closed stock audit, oldest first."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from django.db.models.functions import TruncDate

from apps.library.reports.services.scope import ReportResult, ReportScope
from apps.library.stock_audits.services import summaries_for
from core.tenancy.context import require_current_tenant_id
from core.tenancy.dates import zone_for

FOUR_PLACES = Decimal("0.0001")

#: Read from each audit's summary.
COUNTS = ("expected", "scanned", "missing", "marked_lost", "marked_withdrawn")


def loss_rate(*, missing: int, expected: int) -> Decimal | None:
    """The missing share of the copies expected; None when none were."""
    return (Decimal(missing) / expected).quantize(FOUR_PLACES) if expected else None


def stock_audit_report(scope: ReportScope) -> ReportResult:
    zone = zone_for(require_current_tenant_id())
    audits = list(
        scope.closed_audits()
        .annotate(closed_on=TruncDate("closed_at", tzinfo=zone))
        .filter(scope.in_period("closed_on"))
        .select_related("campus", "book_category")
        # Thousands of ids on a large audit.
        .defer("findings")
        .order_by("closed_at", "pk")
    )
    summaries = summaries_for(audits, scope.user, *scope.keys)
    rows: list[dict[str, Any]] = []
    for audit in audits:
        summary = summaries[audit.pk]
        if summary is None:  # a whole-school audit, and the caller cannot read every campus
            continue
        rows.append(
            {
                "stock_audit_id": audit.pk,
                "campus_name": audit.campus.name if audit.campus else None,
                "book_category_name": audit.book_category.name if audit.book_category else None,
                "closed_on": audit.closed_on,
                **{name: summary[name] for name in COUNTS},
                "loss_rate": loss_rate(missing=summary["missing"], expected=summary["expected"]),
            }
        )
    counts = {name: sum(row[name] for row in rows) for name in COUNTS}
    return ReportResult(
        rows=rows,
        totals={
            "audits": len(rows),
            **counts,
            "loss_rate": loss_rate(missing=counts["missing"], expected=counts["expected"]),
        },
    )
