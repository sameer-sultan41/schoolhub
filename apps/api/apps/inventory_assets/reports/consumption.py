"""Stock issued to staff less what came back, by department and item."""

from __future__ import annotations

from typing import Any

from django.db.models import F, Sum
from django.db.models.functions import Round

from apps.inventory_assets.models import StockMovement, StockMovementType
from apps.inventory_assets.reports.filters import InventoryReportFilters
from core.rbac.permissions import AnyOf, RbacUser, scope_queryset

CONSUMPTION_TYPES = (StockMovementType.ISSUE_OUT, StockMovementType.RETURN_IN)
# An issue lowers the balance, so consumption is the change with its sign turned.
NET_QUANTITY = -Sum("quantity_delta")


def build(
    *,
    filters: InventoryReportFilters,
    user: RbacUser,
    permission: str | AnyOf,
    limit: int | None = None,
) -> list[dict[str, Any]]:
    movements = scope_queryset(
        StockMovement.objects.filter(movement_type__in=CONSUMPTION_TYPES),
        user,
        permission=permission,
        campus_field="stock_item__campus_id",
    ).filter(filters.on_campus("stock_item__campus_id"), filters.in_period("moved_at"))
    groups = (
        movements.values(
            "stock_item_id",
            "stock_item__sku",
            "stock_item__name",
            "stock_item__unit",
            "stock_item__campus__name",
            # The staff member's department today, not on the day of the issue.
            department_id=F("issued_to_staff__department_id"),
            department=F("issued_to_staff__department__name"),
        )
        .annotate(
            total_quantity=NET_QUANTITY,
            total_value=-Sum(Round(F("quantity_delta") * F("unit_cost"), 2)),
        )
        .order_by(
            F("department").asc(nulls_last=True),
            "department_id",
            "stock_item__name",
            "stock_item_id",
        )[:limit]
    )
    return [
        {
            "department_id": group["department_id"],
            "department": group["department"] or "",
            "stock_item_id": group["stock_item_id"],
            "sku": group["stock_item__sku"],
            "item": group["stock_item__name"],
            "campus": group["stock_item__campus__name"],
            "unit": group["stock_item__unit"],
            "quantity": group["total_quantity"],
            "value": group["total_value"],
        }
        for group in groups
    ]
