"""The asset register: every asset, who holds it and what it is worth."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from django.db.models import Prefetch

from apps.inventory_assets.models import (
    GONE_ASSET_STATUSES,
    Asset,
    AssetAssignment,
    AssignmentStatus,
)
from apps.inventory_assets.reports.filters import InventoryReportFilters
from core.money import ZERO
from core.rbac.permissions import AnyOf, RbacUser, scope_queryset


def build(
    *,
    filters: InventoryReportFilters,
    user: RbacUser,
    permission: str | AnyOf,
    limit: int | None = None,
) -> list[dict[str, Any]]:
    assets = scope_queryset(Asset.objects.alive(), user, permission=permission).filter(
        filters.on_campus("campus_id")
    )
    if filters.asset_category_id:
        assets = assets.filter(asset_category_id=filters.asset_category_id)
    if filters.status:
        assets = assets.filter(status=filters.status)
    if filters.holder_staff_id:
        assets = assets.filter(
            assignments__status=AssignmentStatus.ACTIVE,
            assignments__staff_id=filters.holder_staff_id,
        )
    holders = AssetAssignment.objects.filter(status=AssignmentStatus.ACTIVE)
    assets = (
        assets.select_related("asset_category", "campus", "supplier")
        .prefetch_related(
            Prefetch(
                "assignments",
                queryset=holders.select_related("staff", "room"),
                to_attr="active_assignments",
            )
        )
        .order_by("asset_tag", "id")[:limit]
    )
    return [
        {
            "asset_tag": asset.asset_tag,
            "name": asset.name,
            "category": asset.asset_category.name if asset.asset_category else "",
            "campus": asset.campus.name,
            "status": asset.status,
            "condition": asset.condition,
            "holder": next((held.holder_name for held in asset.active_assignments), ""),
            "supplier": asset.supplier.name if asset.supplier else "",
            "purchase_date": asset.purchase_date,
            "purchase_cost": asset.purchase_cost,
            "value": _value(asset),
        }
        for asset in assets
    ]


def _value(asset: Asset) -> Decimal | None:
    if asset.purchase_cost is None:
        return None
    return ZERO if asset.status in GONE_ASSET_STATUSES else asset.purchase_cost
