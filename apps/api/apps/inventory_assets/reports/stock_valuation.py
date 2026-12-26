"""What the stock was worth at the end of a day, by its movements."""

from __future__ import annotations

from typing import Any

from apps.inventory_assets.models import StockItem
from apps.inventory_assets.reports.filters import InventoryReportFilters
from apps.inventory_assets.reports.measures import last_movement
from core.money import quantize_money
from core.rbac.permissions import AnyOf, RbacUser, scope_queryset


def build(
    *,
    filters: InventoryReportFilters,
    user: RbacUser,
    permission: str | AnyOf,
    limit: int | None = None,
) -> list[dict[str, Any]]:
    at = filters.as_of_moment
    items = (
        scope_queryset(StockItem.objects.alive(), user, permission=permission)
        .filter(filters.on_campus("campus_id"))
        .annotate(
            quantity_then=last_movement("balance_after", item="pk", at=at),
            cost_then=last_movement("average_cost_after", item="pk", at=at),
        )
        # An item with no movement yet had no balance to value.
        .filter(quantity_then__isnull=False)
        .select_related("campus")
        .order_by("name", "id")[:limit]
    )
    return [
        {
            "stock_item_id": item.pk,
            "sku": item.sku,
            "item": item.name,
            "campus": item.campus.name,
            "unit": item.unit,
            "quantity": item.quantity_then,
            "average_cost": item.cost_then,
            "value": None
            if item.cost_then is None
            else quantize_money(item.quantity_then * item.cost_then),
        }
        for item in items
    ]
