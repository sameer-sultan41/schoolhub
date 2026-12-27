"""The library's reports and book categories in the reporting catalog (ADR-0053)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from django.db.models import QuerySet

from apps.library.features import FEATURE
from apps.library.models import BookCategory, MemberType
from apps.library.reports.definitions import (
    CIRCULATION,
    OVERDUE,
    STOCK_AUDIT,
    UTILIZATION,
    Report,
)
from apps.library.reports.filters import ReportFilters
from apps.library.reports.services.overdue import overdue_loans
from apps.library.reports.services.scope import ReportScope
from apps.library.reports.services.utilization import UtilizationView
from apps.library.scoping import TITLE_SCOPE, readable_under
from apps.library.titles.serializers import EXPORT_FORMATS
from apps.library.views import FINE_REPORT_EXPORT, REPORT_EXPORT
from core.rbac.models import User
from core.reports import options
from core.reports.registry import registry
from core.reports.tiles import TileContext, TileDefinition, TileValue, tiles
from core.reports.types import Column, FilterSpec, ReportContext, ReportDefinition, ReportRows

FORMATS = tuple(name for name, _ in EXPORT_FORMATS)

CAMPUS = FilterSpec("campus", "reference", options="campus")
CATEGORY = FilterSpec("category", "reference", options="library-category")
CLASS = FilterSpec("class", "reference", options="class")
MEMBER_TYPE = FilterSpec("member_type", "enum", choices=tuple(MemberType.values))
VIEW = FilterSpec("view", "enum", choices=tuple(UtilizationView.values))


def _categories(user: User, permission: str) -> QuerySet[Any]:
    # Like titles, one category list for the whole school (`BookCategoryViewSet`).
    rows = readable_under(BookCategory.objects.alive(), user, permission, scope=TITLE_SCOPE)
    return rows.order_by("name", "pk")


options.register_queryset(
    "library-category", _categories, label=lambda row: row.name, search_fields=("name",)
)


def _flat(totals: dict[str, Any], prefix: str = "") -> dict[str, Any]:
    """Nested totals as one level: ``fines.paid.count`` becomes ``fines_paid_count``."""
    flat: dict[str, Any] = {}
    for name, value in totals.items():
        if isinstance(value, dict):
            flat |= _flat(value, f"{prefix}{name}_")
        else:
            flat[f"{prefix}{name}"] = value
    return flat


def _builder(report: Report) -> Callable[[ReportContext], ReportRows]:
    def build(context: ReportContext) -> ReportRows:
        chosen = context.filters
        filters = ReportFilters(
            as_of=context.tenant.local_date(),
            campus_id=chosen["campus"],
            category_id=chosen["category"],
            class_id=chosen.get("class"),
            member_type=chosen.get("member_type"),
            start_date=chosen.get("start_date"),
            end_date=chosen.get("end_date"),
            view=chosen.get("view"),
        )
        # An export holds only rows both keys allow, as `tasks._report_rows` does.
        keys = (
            (context.view_key, context.export_key)
            if context.mode == "export"
            else (context.view_key,)
        )
        result = report.build(ReportScope(filters=filters, user=context.user, keys=keys))
        return ReportRows(
            rows=report.shown(result.rows[: context.limit], filters),
            totals=_flat(report.totals_serializer(result.totals).data),
        )

    return build


registry.register(
    ReportDefinition(
        key="library.circulation",
        title=CIRCULATION.title,
        description="Books issued, returned and lost per month, by member type and class.",
        features=(FEATURE,),
        view_key=CIRCULATION.view_key,
        export_key=REPORT_EXPORT,
        filters=(CAMPUS, CATEGORY, CLASS, MEMBER_TYPE),
        period="range",
        columns=(
            Column("month", "date"),
            Column("member_type", "enum"),
            Column("class_name", "text"),
            Column("issues", "integer"),
            Column("returns", "integer"),
            Column("lost", "integer"),
            Column("renewals_of_issued_loans", "integer"),
        ),
        formats=FORMATS,
        build=_builder(CIRCULATION),
    )
)

registry.register(
    ReportDefinition(
        key="library.overdue",
        title=OVERDUE.title,
        description="Books out past their due date today, and library fines by status.",
        features=(FEATURE,),
        view_key=OVERDUE.view_key,
        export_key=FINE_REPORT_EXPORT,
        filters=(CAMPUS, CATEGORY, CLASS, MEMBER_TYPE),
        # No past date: books returned since then would be missing.
        period="none",
        columns=(
            Column("book_title", "text"),
            Column("accession_no", "text"),
            Column("campus_name", "text"),
            Column("member_no", "text"),
            Column("member_name", "text"),
            Column("member_type", "enum"),
            Column("class_name", "text"),
            Column("issued_on", "date"),
            Column("due_on", "date"),
            Column("days_late", "integer"),
            Column("ageing_bucket", "enum"),
            Column("pending_fines", "money"),
        ),
        formats=FORMATS,
        build=_builder(OVERDUE),
    )
)

registry.register(
    ReportDefinition(
        key="library.utilization",
        title=UTILIZATION.title,
        description="Most issued, least issued or idle titles, and loans per student.",
        features=(FEATURE,),
        view_key=UTILIZATION.view_key,
        export_key=REPORT_EXPORT,
        filters=(CAMPUS, CATEGORY, VIEW),
        period="range",
        columns=(
            Column("title", "text"),
            Column("authors", "text"),
            Column("book_category_name", "text"),
            Column("copies_held", "integer"),
            Column("issues", "integer"),
        ),
        formats=FORMATS,
        build=_builder(UTILIZATION),
    )
)

registry.register(
    ReportDefinition(
        key="library.stock-audit",
        title=STOCK_AUDIT.title,
        description="The result of each stock audit closed in the period, oldest first.",
        features=(FEATURE,),
        view_key=STOCK_AUDIT.view_key,
        export_key=REPORT_EXPORT,
        filters=(CAMPUS, CATEGORY),
        period="range",
        columns=(
            Column("closed_on", "date"),
            Column("campus_name", "text"),
            Column("book_category_name", "text"),
            Column("expected", "integer"),
            Column("scanned", "integer"),
            Column("missing", "integer"),
            Column("marked_lost", "integer"),
            Column("marked_withdrawn", "integer"),
            # A share from 0 to 1, so not a ``percent``.
            Column("loss_rate", "decimal"),
        ),
        formats=FORMATS,
        build=_builder(STOCK_AUDIT),
    )
)


def _overdue(context: TileContext) -> TileValue:
    scope = ReportScope(
        filters=ReportFilters(as_of=context.today), user=context.user, keys=(context.view_key,)
    )
    return {"overdue_loans": overdue_loans(scope).count()}


tiles.register(
    TileDefinition(
        key="library.overdue",
        title="Overdue books",
        features=(FEATURE,),
        view_key=OVERDUE.view_key,
        report_key="library.overdue",
        figures=(Column("overdue_loans", "integer"),),
        value=_overdue,
    )
)
