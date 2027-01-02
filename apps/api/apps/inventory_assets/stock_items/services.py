"""The rules of a stock item's own fields. Its balance belongs to `stock_movements/services.py`."""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from contextlib import AbstractContextManager
from decimal import Decimal
from typing import Any

from django.db import transaction
from django.db.models import QuerySet
from rest_framework.serializers import ModelSerializer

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
from core.rbac.models import User
from core.rbac.permissions import RbacUser

CREATE_KEY = "inventory.stock-item.create"
UPDATE_KEY = "inventory.stock-item.update"

OPENING_REASON = "Opening balance"
CORRECTION_REASON = "Opening cost corrected"
NO_OPENING_STOCK = "This item has no opening stock to correct."
STOCK_HAS_MOVED = "The opening cost is fixed once other stock has moved."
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


def create_stock_item(
    serializer: ModelSerializer, *, tenant_id: uuid.UUID, user: User, permission: str
) -> tuple[StockItem, StockMovement | None]:
    """The new item of a valid ``serializer``, and its opening movement if it has stock.

    The caller audits both.
    """
    fields = serializer.validated_data
    _assert_can_create(fields, user=user, permission=permission)
    opening_quantity = fields.pop("opening_quantity", None)
    opening_unit_cost = fields.pop("opening_unit_cost", None)
    with refuse_duplicate_sku():
        item = serializer.save(tenant_id=tenant_id, created_by=user.pk, updated_by=user.pk)
    if not opening_quantity:
        return item, None
    opening = post_movement(
        item_id=item.pk,
        movement_type=StockMovementType.ADJUSTMENT,
        increase=True,
        quantity=opening_quantity,
        unit_price=opening_unit_cost,
        reason=OPENING_REASON,
        actor_id=user.pk,
        is_opening=True,
    )
    item.refresh_from_db()
    return item, opening


def _assert_can_create(fields: Mapping[str, Any], *, user: RbacUser, permission: str) -> None:
    assert_campus_usable(fields["campus_id"], user=user, permission=permission)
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


@transaction.atomic
def correct_opening_cost(
    item: StockItem, *, unit_cost: Decimal, actor_id: uuid.UUID
) -> tuple[StockMovement, StockMovement]:
    """Post the opening stock out at its wrong cost and in at ``unit_cost``: the two movements.

    ``item`` is locked, so no other movement can come between. A repeated request is refused,
    because the cost is then already the one it asks for. The caller audits both movements.
    """
    opening_marks = set(item.movements.order_by().values_list("is_opening", flat=True).distinct())
    if not opening_marks:
        raise DomainRuleViolation({"unit_cost": NO_OPENING_STOCK})
    if opening_marks != {True}:
        raise DomainRuleViolation({"unit_cost": STOCK_HAS_MOVED})
    if unit_cost == item.unit_cost:
        raise DomainRuleViolation({"unit_cost": f"The opening cost is already {item.unit_cost}."})
    quantity = item.current_quantity
    # The price is given on the way in only: stock leaves at the average cost, here the wrong one.
    taken_out, put_back = (
        post_movement(
            item_id=item.pk,
            movement_type=StockMovementType.ADJUSTMENT,
            increase=increase,
            quantity=quantity,
            unit_price=unit_cost if increase else None,
            reason=CORRECTION_REASON,
            actor_id=actor_id,
            is_opening=True,
        )
        for increase in (False, True)
    )
    item.refresh_from_db()
    return taken_out, put_back
