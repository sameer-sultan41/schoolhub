"""The finance reports in the reporting catalog (ADR-0053).

`student-ledger` is left out: it is one family's statement, not a report over the school.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from django.db.models import QuerySet

from apps.fees_finance import reports
from apps.fees_finance.models import FeeInvoice, Payment, Refund
from apps.fees_finance.report_serializers import serialize_report_rows
from apps.fees_finance.reports import ReportFilters
from apps.fees_finance.services import FEATURE, REPORT_VIEW_KEY, build_report_rows
from core.rbac.permissions import scope_queryset
from core.reports.registry import registry
from core.reports.tiles import TileContext, TileDefinition, TileValue, tiles
from core.reports.types import (
    ChartSpec,
    Column,
    FilterSpec,
    ReportContext,
    ReportDefinition,
    ReportRows,
)

FEATURES = (FEATURE,)
REPORT_EXPORT_KEY = "fees.report.export"

CAMPUS = FilterSpec("campus", "reference", options="campus")
COLLECTION_FIGURES = (
    Column("count", "integer"),
    Column("total", "money"),
    Column("refunded", "money"),
    Column("net", "money"),
)
STUDENT_FILTERS = (
    CAMPUS,
    FilterSpec("session", "reference", options="session"),
    FilterSpec("class", "reference", options="class"),
)


def _builder(kind: str, *, group_by: str = "day") -> Callable[[ReportContext], ReportRows]:
    def build(context: ReportContext) -> ReportRows:
        chosen = context.filters
        # An as-of report and the aging read only `date_to`, and the grant register neither date.
        as_of = chosen.get("as_of") or context.tenant.local_date()
        rows = build_report_rows(
            kind=kind,
            user=context.user,
            permission=context.scope_key,
            date_from=chosen.get("start_date", as_of),
            date_to=chosen.get("end_date", as_of),
            group_by=group_by,
            filters=ReportFilters(
                campus_id=chosen.get("campus"),
                academic_session_id=chosen.get("session"),
                class_id=chosen.get("class"),
            ),
            limit=context.limit,
        )
        return ReportRows(rows=serialize_report_rows(kind, rows))

    return build


registry.register(
    ReportDefinition(
        key="fees.collection-by-day",
        title="Fee collection by day",
        description="Payments received and refunds paid out on each day of the period.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=STUDENT_FILTERS,
        period="range",
        columns=(Column("day", "date"), *COLLECTION_FIGURES),
        chart=ChartSpec("line", "day", ("total",)),
        build=_builder("collection"),
    )
)

registry.register(
    ReportDefinition(
        key="fees.collection-by-method",
        title="Fee collection by payment method",
        description="Payments received and refunds paid out in the period, by payment method.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=STUDENT_FILTERS,
        period="range",
        columns=(Column("method", "enum"), *COLLECTION_FIGURES),
        chart=ChartSpec("bar", "method", ("total",)),
        compare_on="method",
        build=_builder("collection", group_by="method"),
    )
)

registry.register(
    ReportDefinition(
        key="fees.collection-by-cashier",
        title="Fee collection by cashier",
        description="Payments and refunds in the period, by who received or paid them out.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=STUDENT_FILTERS,
        period="range",
        columns=(Column("received_by", "user"), *COLLECTION_FIGURES),
        chart=ChartSpec("bar", "received_by", ("total",)),
        build=_builder("collection", group_by="cashier"),
    )
)

registry.register(
    ReportDefinition(
        key="fees.outstanding-aging",
        title="Outstanding fees and aging",
        description="What each student owes today, by how many days it is past due.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=STUDENT_FILTERS,
        # No past date: a balance is stored only as it is now.
        period="none",
        columns=(
            Column("admission_number", "text"),
            Column("first_name", "text"),
            Column("last_name", "text"),
            Column("invoice_count", "integer"),
            Column("not_yet_due", "money"),
            Column("bucket_0_30", "money"),
            Column("bucket_31_60", "money"),
            Column("bucket_61_90", "money"),
            Column("bucket_90_plus", "money"),
            Column("total_outstanding", "money"),
        ),
        build=_builder("outstanding-aging"),
    )
)

registry.register(
    ReportDefinition(
        key="fees.grant-register",
        title="Discounts, scholarships and waived fines",
        description="Every discount, scholarship and waived fine, with who approved it.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=STUDENT_FILTERS,
        period="none",
        columns=(
            Column("granted_at", "datetime"),
            Column("grant_type", "enum"),
            Column("admission_number", "text"),
            Column("name", "text"),
            Column("value_type", "enum"),
            # An amount or a percentage, as `value_type` says.
            Column("value", "decimal"),
            Column("status", "enum"),
            Column("approved_by", "user"),
        ),
        build=_builder("grant-register"),
    )
)

registry.register(
    ReportDefinition(
        key="fees.budget-variance",
        title="Budget against actual spending",
        description="Each approved budget and what has been spent from it.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(),
        period="as_of",
        columns=(
            Column("name", "text"),
            Column("period_start", "date"),
            Column("period_end", "date"),
            Column("budgeted", "money"),
            Column("actual", "money"),
            Column("variance", "money"),
            Column("utilisation_percent", "percent"),
        ),
        chart=ChartSpec("bar", "name", ("budgeted", "actual")),
        build=_builder("budget-variance"),
    )
)

registry.register(
    ReportDefinition(
        key="fees.expense-register",
        title="Expense register",
        description="Every expense in the period, whatever its status.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(CAMPUS,),
        period="range",
        columns=(
            Column("expense_date", "date"),
            Column("expense_no", "text"),
            Column("category_code", "text"),
            Column("category_name", "text"),
            Column("campus_name", "text"),
            Column("vendor_name", "text"),
            Column("description", "text"),
            Column("amount", "money"),
            Column("tax_amount", "money"),
            Column("status", "enum"),
            Column("approved_by", "user"),
        ),
        build=_builder("expense-register"),
    )
)

registry.register(
    ReportDefinition(
        key="fees.income-vs-expense",
        title="Income and expense",
        description="The net of each income and expense account over the period.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(),
        period="range",
        columns=(
            Column("code", "text"),
            Column("name", "text"),
            Column("account_type", "enum"),
            Column("total_debit", "money"),
            Column("total_credit", "money"),
            Column("net", "money"),
        ),
        chart=ChartSpec("bar", "name", ("net",)),
        build=_builder("income-vs-expense"),
    )
)

registry.register(
    ReportDefinition(
        key="fees.trial-balance",
        title="Trial balance",
        description="The debits, credits and balance of every account over the period.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(),
        period="range",
        columns=(
            Column("code", "text"),
            Column("name", "text"),
            Column("account_type", "enum"),
            Column("total_debit", "money"),
            Column("total_credit", "money"),
            Column("balance", "money"),
        ),
        build=_builder("trial-balance"),
    )
)


def _reached(rows: QuerySet[Any], context: TileContext) -> QuerySet[Any]:
    """As `build_report_rows` scopes payments, refunds and invoices."""
    return scope_queryset(
        rows, context.user, permission=context.view_key, campus_field="student__campus_id"
    )


def _collected_this_month(context: TileContext) -> TileValue:
    first, last = context.this_month
    totals = reports.collection_totals(
        _reached(Payment.objects.alive(), context),
        refunds=_reached(Refund.objects.alive(), context),
        date_from=first,
        date_to=last,
        tz=context.tenant.zone,
    )
    return {"net": totals["net"]}


def _outstanding(context: TileContext) -> TileValue:
    totals = reports.aging_totals(
        _reached(FeeInvoice.objects.alive(), context), as_of=context.today
    )
    return {"total_outstanding": totals["total_outstanding"]}


tiles.register(
    TileDefinition(
        key="fees.collected-this-month",
        title="Fees collected this month",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        report_key="fees.collection-by-day",
        report_period="this_month",
        figures=(Column("net", "money"),),
        value=_collected_this_month,
    )
)

tiles.register(
    TileDefinition(
        key="fees.outstanding",
        title="Fees outstanding",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        report_key="fees.outstanding-aging",
        figures=(Column("total_outstanding", "money"),),
        value=_outstanding,
    )
)
