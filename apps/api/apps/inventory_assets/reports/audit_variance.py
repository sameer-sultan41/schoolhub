"""What each closed stock count found against the books, at the item's average cost."""

from __future__ import annotations

from typing import Any

from django.db.models import OuterRef

from apps.inventory_assets.models import StockAuditItem, StockAuditStatus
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
    counts = (
        scope_queryset(
            StockAuditItem.objects.alive().filter(
                stock_audit__status=StockAuditStatus.CLOSED, counted_quantity__isnull=False
            ),
            user,
            permission=permission,
            campus_field="stock_audit__campus_id",
        )
        .filter(
            filters.on_campus("stock_audit__campus_id"), filters.in_period("stock_audit__closed_at")
        )
        .annotate(
            cost_then=last_movement(
                "average_cost_after", item="stock_item_id", at=OuterRef("counted_at")
            )
        )
        .select_related("stock_audit__campus", "stock_item")
        .order_by("stock_audit__closed_at", "stock_audit_id", "stock_item__name", "id")[:limit]
    )
    rows = []
    for count in counts:
        variance = count.variance
        cost = count.cost_then
        rows.append(
            {
                "stock_audit_id": count.stock_audit_id,
                "closed_on": count.stock_audit.closed_at.astimezone(filters.zone).date(),
                "campus": count.stock_audit.campus.name,
                "stock_item_id": count.stock_item_id,
                "sku": count.stock_item.sku,
                "item": count.stock_item.name,
                "expected_quantity": count.expected_quantity,
                "counted_quantity": count.counted_quantity,
                "variance": variance,
                "unit_cost": cost,
                "variance_value": (
                    None if variance is None or cost is None else quantize_money(variance * cost)
                ),
            }
        )
    return rows
