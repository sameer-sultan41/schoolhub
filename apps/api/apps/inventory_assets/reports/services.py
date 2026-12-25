"""The inventory reports: who builds each, what it takes, and the totals of its money columns."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import Any, Protocol

from django.utils.timezone import localdate

from apps.inventory_assets.models import ORDERED_STATUSES
from apps.inventory_assets.reports import (
    audit_variance,
    consumption,
    maintenance_cost,
    procurement,
    register,
    stock_valuation,
)
from apps.inventory_assets.reports.filters import InventoryReportFilters
from apps.school_organization.models import Campus
from core.money import ZERO
from core.rbac.permissions import AnyOf, RbacUser, scope_queryset

VIEW_KEY = "inventory.report.view"
EXPORT_KEY = "inventory.report.export"
EXPORT_JOB = "inventory.report-export"
# Past this many rows a report is refused inline and offered as an export.
INLINE_ROW_LIMIT = 1000

ASSET_REGISTER = "asset-register"
STOCK_VALUATION = "stock-valuation"
STOCK_CONSUMPTION = "stock-consumption"
PROCUREMENT = "procurement"
PROCUREMENT_SPEND = "procurement-spend"
AUDIT_VARIANCE = "audit-variance"
MAINTENANCE_COST = "maintenance-cost"

PERIOD_FILTERS = frozenset({"campus_id", "date_from", "date_to"})


class Builder(Protocol):
    def __call__(
        self,
        *,
        filters: InventoryReportFilters,
        user: RbacUser,
        permission: str | AnyOf,
        limit: int | None = None,
    ) -> list[dict[str, Any]]: ...


@dataclass(frozen=True)
class Report:
    build: Builder
    filters: frozenset[str]
    money_columns: tuple[str, ...]
    # The rows the totals count, all of them when None, and how the contract says so.
    is_totaled: Callable[[Mapping[str, Any]], bool] | None = None
    totals_note: str = ""


def _is_placed(row: Mapping[str, Any]) -> bool:
    return row["status"] in ORDERED_STATUSES


REPORTS: dict[str, Report] = {
    ASSET_REGISTER: Report(
        register.build,
        frozenset({"campus_id", "asset_category_id", "status", "holder_staff_id"}),
        ("purchase_cost", "value"),
    ),
    STOCK_VALUATION: Report(stock_valuation.build, frozenset({"campus_id", "as_of"}), ("value",)),
    STOCK_CONSUMPTION: Report(consumption.build, PERIOD_FILTERS, ("value",)),
    PROCUREMENT: Report(
        procurement.build,
        PERIOD_FILTERS,
        ("ordered_value", "received_value", "outstanding_value", "received_not_billed"),
        is_totaled=_is_placed,
        totals_note="The totals count only orders sent to the supplier.",
    ),
    PROCUREMENT_SPEND: Report(
        procurement.build_spend,
        PERIOD_FILTERS,
        ("ordered_value", "received_value", "billed_value"),
    ),
    AUDIT_VARIANCE: Report(audit_variance.build, PERIOD_FILTERS, ("variance_value",)),
    MAINTENANCE_COST: Report(maintenance_cost.build, PERIOD_FILTERS, ("cost", "tax")),
}


def build_report_rows(
    *,
    kind: str,
    filters: InventoryReportFilters,
    user: RbacUser,
    permission: str | AnyOf,
    limit: int | None = None,
) -> list[dict[str, Any]]:
    """The rows of ``kind`` that ``permission`` reaches, the key the request was admitted on."""
    return REPORTS[kind].build(filters=filters, user=user, permission=permission, limit=limit)


def report_totals(kind: str, rows: Iterable[Mapping[str, Any]]) -> dict[str, str]:
    """The sum of each money column; a row without a value adds nothing."""
    is_totaled = REPORTS[kind].is_totaled
    listed = [row for row in rows if is_totaled is None or is_totaled(row)]
    return {
        column: str(sum((row[column] for row in listed if row[column] is not None), ZERO))
        for column in REPORTS[kind].money_columns
    }


def export_title(
    kind: str, *, filters: InventoryReportFilters, user: RbacUser, permission: str | AnyOf
) -> str:
    """The report with the date or period and the campus it covers, for the file and its name."""
    parts = [f"Inventory {kind.replace('-', ' ')}"]
    if "as_of" in REPORTS[kind].filters:
        parts.append(str(filters.as_of or localdate(timezone=filters.zone)))
    elif filters.date_from and filters.date_to:
        parts.append(f"{filters.date_from} to {filters.date_to}")
    elif filters.date_from:
        parts.append(f"from {filters.date_from}")
    elif filters.date_to:
        parts.append(f"until {filters.date_to}")
    if filters.campus_id:
        # Scoped as the rows are, so a file does not reveal the name of another campus.
        campuses = scope_queryset(
            Campus.objects.all(), user, permission=permission, campus_field="id"
        )
        name = campuses.filter(pk=filters.campus_id).values_list("name", flat=True).first()
        parts.append(name or "unknown campus")
    return ", ".join(parts)
