"""The inventory reports in the reporting catalog (ADR-0053), and their category choices.

The asset register's holder filter is left out: it needs a people picker.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from django.db.models import QuerySet

from apps.inventory_assets.models import AssetCategory, AssetStatus, StockItem, StockItemStatus
from apps.inventory_assets.reports import services
from apps.inventory_assets.reports.filters import InventoryReportFilters
from apps.inventory_assets.reports.serializers import ROW_SERIALIZERS
from apps.inventory_assets.reports.services import EXPORT_KEY, VIEW_KEY
from apps.inventory_assets.reports.viewset import TITLES
from apps.inventory_assets.stock_items.filters import BELOW_REORDER
from apps.inventory_assets.views import FEATURE
from core.rbac.models import User
from core.rbac.permissions import scope_queryset
from core.reports import options
from core.reports.registry import registry
from core.reports.tiles import TileContext, TileDefinition, TileValue, tiles
from core.reports.types import Column, FilterSpec, ReportContext, ReportDefinition, ReportRows

FEATURES = (FEATURE,)

CAMPUS = FilterSpec("campus", "reference", options="campus")


def _asset_categories(user: User, permission: str) -> QuerySet[Any]:
    # As `AssetCategoryViewSet`: one list for the whole school.
    rows = scope_queryset(
        AssetCategory.objects.alive(), user, permission=permission, campus_field=None
    )
    return rows.select_related("parent").order_by("name", "pk")


def _category_label(category: AssetCategory) -> str:
    """With its parent: a name is unique only within one parent."""
    return f"{category.parent.name} / {category.name}" if category.parent else category.name


options.register_queryset(
    "asset-category",
    _asset_categories,
    label=_category_label,
    search_fields=("name", "parent__name"),
)


def _builder(kind: str) -> Callable[[ReportContext], ReportRows]:
    def build(context: ReportContext) -> ReportRows:
        chosen = context.filters
        rows = services.build_report_rows(
            kind=kind,
            filters=InventoryReportFilters(
                campus_id=chosen["campus"],
                asset_category_id=chosen.get("asset_category"),
                status=chosen.get("status"),
                date_from=chosen.get("start_date"),
                date_to=chosen.get("end_date"),
                as_of=chosen.get("as_of"),
                timezone=context.tenant.timezone,
            ),
            user=context.user,
            permission=context.scope_key,
            limit=context.limit,
        )
        return ReportRows(
            rows=[dict(row) for row in ROW_SERIALIZERS[kind](rows, many=True).data],
            totals=services.report_totals(kind, rows),
        )

    return build


registry.register(
    ReportDefinition(
        key="inventory.asset-register",
        title=TITLES[services.ASSET_REGISTER],
        description="Every asset, who holds it now and what it is worth.",
        features=FEATURES,
        view_key=VIEW_KEY,
        export_key=EXPORT_KEY,
        filters=(
            CAMPUS,
            FilterSpec("asset_category", "reference", options="asset-category"),
            FilterSpec("status", "enum", choices=tuple(AssetStatus.values)),
        ),
        period="none",
        columns=(
            Column("asset_tag", "text"),
            Column("name", "text"),
            Column("category", "text"),
            Column("campus", "text"),
            Column("status", "enum"),
            Column("condition", "enum"),
            Column("holder", "text"),
            Column("supplier", "text"),
            Column("purchase_date", "date"),
            Column("purchase_cost", "money"),
            Column("value", "money"),
        ),
        build=_builder(services.ASSET_REGISTER),
    )
)

registry.register(
    ReportDefinition(
        key="inventory.stock-valuation",
        title=TITLES[services.STOCK_VALUATION],
        description="The quantity and value of each stock item at the end of a day.",
        features=FEATURES,
        view_key=VIEW_KEY,
        export_key=EXPORT_KEY,
        filters=(CAMPUS,),
        period="as_of",
        allows_future=False,
        columns=(
            Column("sku", "text"),
            Column("item", "text"),
            Column("campus", "text"),
            Column("unit", "text"),
            Column("quantity", "decimal"),
            Column("average_cost", "money"),
            Column("value", "money"),
        ),
        build=_builder(services.STOCK_VALUATION),
    )
)

registry.register(
    ReportDefinition(
        key="inventory.stock-consumption",
        title=TITLES[services.STOCK_CONSUMPTION],
        description="Stock issued less stock returned, by the department that took it.",
        features=FEATURES,
        view_key=VIEW_KEY,
        export_key=EXPORT_KEY,
        filters=(CAMPUS,),
        period="range",
        columns=(
            Column("department", "text"),
            Column("sku", "text"),
            Column("item", "text"),
            Column("campus", "text"),
            Column("unit", "text"),
            Column("quantity", "decimal"),
            Column("value", "money"),
        ),
        build=_builder(services.STOCK_CONSUMPTION),
    )
)

registry.register(
    ReportDefinition(
        key="inventory.procurement",
        title=TITLES[services.PROCUREMENT],
        description=(
            "Purchase orders by supplier and status, with what was received and billed. "
            "The totals count only orders sent to the supplier."
        ),
        features=FEATURES,
        view_key=VIEW_KEY,
        export_key=EXPORT_KEY,
        filters=(CAMPUS,),
        period="range",
        columns=(
            Column("supplier", "text"),
            Column("status", "enum"),
            Column("order_count", "integer"),
            Column("ordered_value", "money"),
            Column("received_value", "money"),
            Column("outstanding_value", "money"),
            Column("received_not_billed", "money"),
            Column("average_lead_days", "decimal"),
        ),
        build=_builder(services.PROCUREMENT),
    )
)

registry.register(
    ReportDefinition(
        key="inventory.procurement-spend",
        title=TITLES[services.PROCUREMENT_SPEND],
        description="What was ordered, received and billed in each expense category.",
        features=FEATURES,
        view_key=VIEW_KEY,
        export_key=EXPORT_KEY,
        filters=(CAMPUS,),
        period="range",
        columns=(
            Column("expense_category", "text"),
            Column("ordered_value", "money"),
            Column("received_value", "money"),
            Column("billed_value", "money"),
        ),
        build=_builder(services.PROCUREMENT_SPEND),
    )
)

registry.register(
    ReportDefinition(
        key="inventory.audit-variance",
        title=TITLES[services.AUDIT_VARIANCE],
        description="Counted against expected stock in each audit closed in the period.",
        features=FEATURES,
        view_key=VIEW_KEY,
        export_key=EXPORT_KEY,
        filters=(CAMPUS,),
        period="range",
        columns=(
            Column("closed_on", "date"),
            Column("campus", "text"),
            Column("sku", "text"),
            Column("item", "text"),
            Column("expected_quantity", "decimal"),
            Column("counted_quantity", "decimal"),
            Column("variance", "decimal"),
            Column("unit_cost", "money"),
            Column("variance_value", "money"),
        ),
        build=_builder(services.AUDIT_VARIANCE),
    )
)

registry.register(
    ReportDefinition(
        key="inventory.maintenance-cost",
        title=TITLES[services.MAINTENANCE_COST],
        description="What each asset cost to maintain, and how long it was out of service.",
        features=FEATURES,
        view_key=VIEW_KEY,
        export_key=EXPORT_KEY,
        filters=(CAMPUS,),
        period="range",
        columns=(
            Column("asset_tag", "text"),
            Column("name", "text"),
            Column("category", "text"),
            Column("campus", "text"),
            Column("completed_work", "integer"),
            Column("cost", "money"),
            Column("tax", "money"),
            Column("days_out_of_service", "decimal"),
        ),
        build=_builder(services.MAINTENANCE_COST),
    )
)


def _low_stock(context: TileContext) -> TileValue:
    items = scope_queryset(StockItem.objects.alive(), context.user, permission=context.view_key)
    # Only what can be restocked, as the reorder suggestions count.
    low = items.filter(BELOW_REORDER, status=StockItemStatus.ACTIVE)
    return {"low_stock_items": low.count()}


tiles.register(
    TileDefinition(
        key="inventory.low-stock",
        title="Low stock",
        features=FEATURES,
        view_key=VIEW_KEY,
        report_key="inventory.stock-valuation",
        report_period="today",
        figures=(Column("low_stock_items", "integer"),),
        value=_low_stock,
    )
)
