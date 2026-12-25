"""Receiving a placed purchase order: receipts, the stock and assets they bring, closing short."""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Sequence
from decimal import Decimal
from typing import Any, NamedTuple

from django.contrib.auth.base_user import AbstractBaseUser
from django.db import transaction
from django.db.models import Prefetch, QuerySet

from apps.inventory_assets.assets.services import (
    ALLOCATED_TAG_TAKEN,
    allocate_asset_tags,
    refuse_duplicate_tag,
)
from apps.inventory_assets.constraints import raise_on_duplicate
from apps.inventory_assets.dates import assert_not_future
from apps.inventory_assets.models import (
    MAX_RECEIPT_ASSETS,
    Asset,
    AssetCondition,
    AssetStatus,
    PurchaseOrder,
    PurchaseOrderItem,
    PurchaseOrderItemType,
    PurchaseOrderStatus,
    PurchaseReceipt,
    PurchaseReceiptItem,
    StockMovementType,
)
from apps.inventory_assets.purchase_orders.services.drafts import (
    OrderUpdate,
    assert_status,
    change_order,
    lock_order,
)
from apps.inventory_assets.stock_movements.services import (
    MALFORMED_QUANTITY,
    Posting,
    lock_items,
    record_posting,
)
from apps.inventory_assets.versions import assert_version
from core.api.exceptions import DomainRuleViolation
from core.idempotency.services import IdempotencyKeyReused
from core.money import quantize_money

RECEIVE_KEY = "inventory.purchase-order.receive"

RECEIVABLE = (PurchaseOrderStatus.ORDERED, PurchaseOrderStatus.PARTIALLY_RECEIVED)

NOT_RECEIVABLE = "Only a placed order that is still open can be received."
NOT_CLOSABLE = "Only a partially received order can be closed short."
NO_LINES = "List at least one received line."
UNKNOWN_LINE = "Choose a line of this order."
LINE_LISTED_TWICE = "List each order line once."
ASSETS_NOT_WHOLE = "Receive a whole number of assets."
TOO_MANY_ASSETS = (
    f"One receipt registers at most {MAX_RECEIPT_ASSETS} assets. "
    "Receive the rest in another receipt."
)
BEFORE_ORDER = "This date is before the order was placed."

# An order line describes assets in up to 200 characters, the register names one in 150.
ASSET_NAME_LENGTH = Asset._meta.get_field("name").max_length

RECEIVED_ASSET_FIELDS = (
    "asset_tag",
    "name",
    "asset_category_id",
    "campus_id",
    "supplier_id",
    "purchase_order_id",
    "purchase_date",
    "purchase_cost",
    "condition",
    "status",
)


class ReceivedLine(NamedTuple):
    """How much of one order line arrived."""

    id: uuid.UUID
    quantity: Decimal


class Receiving(NamedTuple):
    """The receipt and what it changed; ``update`` is None when the key had already received it."""

    receipt: PurchaseReceipt
    update: OrderUpdate | None
    assets: list[Asset]


def with_lines(receipts: QuerySet[PurchaseReceipt]) -> QuerySet[PurchaseReceipt]:
    lines = PurchaseReceiptItem.objects.select_related("purchase_order_item__stock_item")
    return receipts.prefetch_related(Prefetch("lines", queryset=lines))


@transaction.atomic
def receive_order(
    orders: QuerySet[PurchaseOrder],
    order_id: uuid.UUID,
    *,
    seen: datetime.datetime,
    received_on: datetime.date,
    delivery_note_no: str,
    lines: Sequence[ReceivedLine],
    request_key: str,
    user: AbstractBaseUser,
) -> Receiving:
    """Record a delivery: stock is posted and assets are registered for every line, or for none.

    Locks the order, then its stock items by id, then the tag counter.
    """
    order = lock_order(orders, order_id)
    receipt = PurchaseReceipt(
        tenant_id=order.tenant_id,
        purchase_order=order,
        received_on=received_on,
        delivery_note_no=delivery_note_no,
        idempotency_key=request_key,
        received_by=user.pk,
        created_by=user.pk,
    )
    # Before any other check: a retry may come after the order was completed or closed.
    earlier = with_lines(PurchaseReceipt.objects.filter(idempotency_key=request_key)).first()
    if earlier is not None:
        _assert_same_receipt(earlier, receipt, lines)
        return Receiving(earlier, None, [])

    assert_version(seen, order)
    assert_status(order, *RECEIVABLE, refusal=NOT_RECEIVABLE)
    assert_not_future(received_on, tenant_id=order.tenant_id, field="received_on")
    if order.order_date is not None and received_on < order.order_date:
        raise DomainRuleViolation({"received_on": BEFORE_ORDER})
    order_lines = {line.pk: line for line in order.lines.all()}
    _assert_lines_receivable(lines, order_lines)

    received = [(order_lines[line_id], quantity) for line_id, quantity in lines]
    lock_items(*(line.stock_item_id for line, _ in received if line.stock_item_id is not None))
    # The same key may be recording a receipt of another order right now.
    with raise_on_duplicate("purchase_receipts_key_unique", IdempotencyKeyReused()):
        receipt.save()
    PurchaseReceiptItem.objects.bulk_create(
        PurchaseReceiptItem(
            tenant_id=order.tenant_id,
            purchase_receipt=receipt,
            purchase_order_item=line,
            quantity=quantity,
            created_by=user.pk,
        )
        for line, quantity in received
    )
    _post_stock(receipt, received)
    assets = _register_assets(order, receipt, received)

    before = _received_quantities(received)
    for line, quantity in received:
        line.received_quantity += quantity
        line.updated_by = user.pk
        line.save(update_fields=["received_quantity", "updated_by", "updated_at"])
    is_complete = all(line.received_quantity == line.quantity for line in order_lines.values())
    update = change_order(
        order,
        user,
        status=(
            PurchaseOrderStatus.RECEIVED if is_complete else PurchaseOrderStatus.PARTIALLY_RECEIVED
        ),
    )
    update.before["lines"] = before
    update.after.update(lines=_received_quantities(received), receipt_id=receipt.pk)
    stored = with_lines(PurchaseReceipt.objects.filter(pk=receipt.pk)).get()
    return Receiving(stored, update, assets)


@transaction.atomic
def close_order(
    orders: QuerySet[PurchaseOrder], order_id: uuid.UUID, *, reason: str, user: AbstractBaseUser
) -> OrderUpdate:
    """End an order whose rest will not arrive. One nothing arrived for is canceled instead."""
    order = lock_order(orders, order_id)
    assert_status(order, PurchaseOrderStatus.PARTIALLY_RECEIVED, refusal=NOT_CLOSABLE)
    return change_order(
        order, user, status=PurchaseOrderStatus.CLOSED_SHORT, closed_short_reason=reason
    )


def received_asset_state(asset: Asset) -> dict[str, Any]:
    """What receiving sets on a new asset: for the audit log."""
    return {field: getattr(asset, field) for field in RECEIVED_ASSET_FIELDS}


def _assert_same_receipt(
    earlier: PurchaseReceipt, asked: PurchaseReceipt, lines: Sequence[ReceivedLine]
) -> None:
    """A key answers again only for the order and the body it was first used with."""
    fields = ("purchase_order_id", "received_on", "delivery_note_no")
    stored = sorted((line.purchase_order_item_id, line.quantity) for line in earlier.lines.all())
    if stored != sorted(lines) or any(
        getattr(earlier, field) != getattr(asked, field) for field in fields
    ):
        raise IdempotencyKeyReused()


def _assert_lines_receivable(
    lines: Sequence[ReceivedLine], order_lines: dict[uuid.UUID, PurchaseOrderItem]
) -> None:
    """Refuse the whole receipt, naming everything wrong with its lines."""
    if not lines:
        raise DomainRuleViolation({"lines": NO_LINES})
    refusals: dict[str, str] = {}
    seen: set[uuid.UUID] = set()
    for index, (line_id, quantity) in enumerate(lines):
        line = order_lines.get(line_id)
        if line is None:
            refusals[f"lines.{index}.id"] = UNKNOWN_LINE
        elif line_id in seen:
            refusals[f"lines.{index}.id"] = LINE_LISTED_TWICE
        elif refusal := _quantity_refusal(line, quantity):
            refusals[f"lines.{index}.quantity"] = refusal
        seen.add(line_id)
    if refusals:
        raise DomainRuleViolation(refusals)
    assets = sum(
        quantity
        for line_id, quantity in lines
        if order_lines[line_id].item_type == PurchaseOrderItemType.ASSET
    )
    if assets > MAX_RECEIPT_ASSETS:
        raise DomainRuleViolation({"lines": TOO_MANY_ASSETS})


def _quantity_refusal(line: PurchaseOrderItem, quantity: Decimal) -> str | None:
    if quantity <= 0 or quantity != quantize_money(quantity):
        return MALFORMED_QUANTITY
    if line.item_type == PurchaseOrderItemType.ASSET and quantity % 1:
        return ASSETS_NOT_WHOLE
    remaining = line.quantity - line.received_quantity
    if quantity > remaining:
        return f"Only {remaining} left to receive."
    return None


def _post_stock(
    receipt: PurchaseReceipt, received: Sequence[tuple[PurchaseOrderItem, Decimal]]
) -> None:
    """Add the stock lines to the ledger at the price of their line, which has no tax in it."""
    for index, (line, quantity) in enumerate(received):
        if line.stock_item_id is None:
            continue
        # The ledger refuses an item that went inactive, or a balance that grows too large.
        paths = {"stock_item_id": f"lines.{index}.id", "quantity": f"lines.{index}.quantity"}
        try:
            record_posting(
                Posting(
                    item_id=line.stock_item_id,
                    movement_type=StockMovementType.PURCHASE_IN,
                    quantity=quantity,
                    actor_id=receipt.received_by,
                    unit_price=line.unit_price,
                    reference=str(receipt.pk),
                    purchase_order_item_id=line.pk,
                )
            )
        except DomainRuleViolation as refusal:
            if not isinstance(refusal.detail, dict):
                raise
            raise DomainRuleViolation(
                {paths.get(field, field): message for field, message in refusal.detail.items()}
            ) from refusal


def _register_assets(
    order: PurchaseOrder,
    receipt: PurchaseReceipt,
    received: Sequence[tuple[PurchaseOrderItem, Decimal]],
) -> list[Asset]:
    """One tagged asset in store per unit; its serial number is entered later."""
    units = [
        line
        for line, quantity in received
        if line.item_type == PurchaseOrderItemType.ASSET
        for _ in range(int(quantity))
    ]
    if not units:
        return []
    tags = allocate_asset_tags(tenant_id=order.tenant_id, count=len(units))
    # A supplier or category deactivated since the order does not stop goods that have arrived.
    with refuse_duplicate_tag(ALLOCATED_TAG_TAKEN):
        return Asset.objects.bulk_create(
            Asset(
                tenant_id=order.tenant_id,
                asset_tag=tag,
                name=line.description[:ASSET_NAME_LENGTH].rstrip(),
                asset_category_id=line.asset_category_id,
                campus_id=order.campus_id,
                supplier_id=order.supplier_id,
                purchase_order=order,
                purchase_date=receipt.received_on,
                purchase_cost=line.unit_price,
                condition=AssetCondition.NEW,
                status=AssetStatus.IN_STORE,
                created_by=receipt.received_by,
                updated_by=receipt.received_by,
            )
            for tag, line in zip(tags, units, strict=True)
        )


def _received_quantities(
    received: Sequence[tuple[PurchaseOrderItem, Decimal]],
) -> list[dict[str, Any]]:
    return [{"id": line.pk, "received_quantity": line.received_quantity} for line, _ in received]
