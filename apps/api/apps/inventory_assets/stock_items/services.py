"""The rules of a stock item's own fields. Its balance belongs to `stock_movements/services.py`."""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from contextlib import AbstractContextManager
from decimal import Decimal
from typing import Any

from django.db.models import QuerySet

from apps.inventory_assets.constraints import refuse_duplicate
from apps.inventory_assets.models import (
    OPEN_REQUEST_STATUSES,
    OPEN_STATUSES,
    PurchaseOrderItem,
    StockAdjustmentStatus,
    StockAuditItem,
    StockAuditStatus,
    StockItem,
    StockMovement,
    StockMovementType,
    StockRequestItem,
)
from apps.inventory_assets.references import assert_campus_usable, assert_category_usable
from apps.inventory_assets.stock_movements.services import post_movement
from core.api.exceptions import DomainRuleViolation
from core.rbac.permissions import RbacUser

CREATE_KEY = "inventory.stock-item.create"
UPDATE_KEY = "inventory.stock-item.update"

OPENING_REASON = "Opening balance"
UNIT_MOVED = "The unit is fixed once the item has a movement."
UNIT_REQUESTED = "The unit is fixed while the item is on an open stock request."
UNIT_ADJUSTED = "The unit is fixed while the item has a pending adjustment."
UNIT_COUNTED = "The unit is fixed while the item is counted on an open stock audit."
UNIT_ON_ORDER = "The unit is fixed while the item is on an open purchase order."


def refuse_duplicate_sku() -> AbstractContextManager[None]:
    return refuse_duplicate(
        "stock_items_sku_unique",
        field="sku",
        message="This campus already has a stock item with this SKU.",
    )


def assert_can_create(fields: Mapping[str, Any], *, user: RbacUser) -> None:
    assert_campus_usable(fields["campus_id"], user=user, permission=CREATE_KEY)
    if (category_id := fields.get("asset_category_id")) is not None:
        assert_category_usable(category_id)
    if fields.get("opening_unit_cost") is not None and not fields.get("opening_quantity"):
        raise DomainRuleViolation({"opening_unit_cost": "Enter the opening quantity it is for."})


def assert_can_update(item: StockItem, changes: Mapping[str, Any]) -> None:
    """``item`` is locked, so nothing is posted, requested, counted or ordered before the save."""
    for field in ("opening_quantity", "opening_unit_cost"):
        if field in changes:
            raise DomainRuleViolation({field: "This is accepted only when the item is created."})
    if changes.get("campus_id", item.campus_id) != item.campus_id:
        raise DomainRuleViolation(
            {"campus_id": "A stock item stays on its campus. Transfer the stock instead."}
        )
    if changes.get("unit", item.unit) != item.unit:
        _assert_unit_can_change(item)
    category_id = changes.get("asset_category_id")
    if category_id is not None and category_id != item.asset_category_id:
        assert_category_usable(category_id)


def _assert_unit_can_change(item: StockItem) -> None:
    """Refuse while a stored quantity of ``item`` would be read in the new unit.

    Whoever stores such a quantity locks the item first, so none is missed here.
    """
    requested = StockRequestItem.objects.filter(
        stock_item=item, stock_request__status__in=OPEN_REQUEST_STATUSES
    )
    counted = StockAuditItem.objects.filter(
        stock_item=item,
        stock_audit__status=StockAuditStatus.COUNTING,
        counted_quantity__isnull=False,
    )
    on_order = PurchaseOrderItem.objects.filter(
        stock_item=item, purchase_order__status__in=OPEN_STATUSES
    )
    uses: tuple[tuple[QuerySet[Any], str], ...] = (
        (item.movements.all(), UNIT_MOVED),
        (requested, UNIT_REQUESTED),
        (item.adjustments.filter(status=StockAdjustmentStatus.PENDING), UNIT_ADJUSTED),
        (counted, UNIT_COUNTED),
        (on_order, UNIT_ON_ORDER),
    )
    for rows, message in uses:
        if rows.exists():
            raise DomainRuleViolation({"unit": message})


def post_opening_balance(
    item: StockItem, *, quantity: Decimal, unit_cost: Decimal | None, actor_id: uuid.UUID
) -> StockMovement:
    return post_movement(
        item_id=item.pk,
        movement_type=StockMovementType.ADJUSTMENT,
        increase=True,
        quantity=quantity,
        unit_price=unit_cost,
        reason=OPENING_REASON,
        actor_id=actor_id,
    )
