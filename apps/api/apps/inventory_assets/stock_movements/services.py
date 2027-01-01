"""The stock ledger: the only code that writes a movement or an item's balance (ADR-0048).

Lock order: the staff row, then the stock items by id. The key of a retried request is looked
up under the item's lock, so of two equal requests at once the second finds the first's row.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from apps.inventory_assets import notifications
from apps.inventory_assets.models import (
    INCOMING_MOVEMENT_TYPES,
    StockItem,
    StockItemStatus,
    StockMovement,
    StockMovementType,
)
from apps.inventory_assets.notices import log_failed_notice
from apps.inventory_assets.references import (
    UNKNOWN_STAFF,
    assert_can_receive,
    lock_staff_if_exists,
)
from core.api.exceptions import DomainRuleViolation
from core.idempotency.services import IdempotencyKeyReused
from core.money import MONEY_MAX, ZERO, quantize_money
from core.notifications.services import Recipient, notify
from core.rbac.permissions import RbacUser, holders_reaching_campus, scope_queryset

logger = logging.getLogger(__name__)

VIEW_KEY = "inventory.stock-movement.view"
CREATE_KEY = "inventory.stock-movement.create"

UNKNOWN_ITEM = "Choose an existing stock item."
LISTED_TWICE = "List each item once."
SMALLEST_QUANTITY = Decimal("0.01")
MALFORMED_QUANTITY = "Enter a quantity above zero with at most two decimals."
INACTIVE_ITEM = "This stock item is inactive and takes no new stock."

STAFF_TYPES = (StockMovementType.ISSUE_OUT, StockMovementType.RETURN_IN)
REASON_TYPES = (StockMovementType.ADJUSTMENT, StockMovementType.WRITE_OFF)
# What an inactive item no longer takes; a return and a count of what it holds still post.
NEW_STOCK_TYPES = (StockMovementType.PURCHASE_IN, StockMovementType.TRANSFER_IN)


@dataclass(frozen=True, kw_only=True)
class Posting:
    """One movement to record. ``increase`` gives an adjustment, and only that, its direction."""

    item_id: uuid.UUID
    movement_type: str
    quantity: Decimal
    actor_id: uuid.UUID
    increase: bool | None = None
    unit_price: Decimal | None = None
    reason: str = ""
    reference: str = ""
    issued_to_staff_id: uuid.UUID | None = None
    transfer_id: uuid.UUID | None = None
    purchase_order_item_id: uuid.UUID | None = None
    request_key: str | None = None
    # The opening balance, or a correction of its cost.
    is_opening: bool = False

    @property
    def is_incoming(self) -> bool:
        return self.movement_type in INCOMING_MOVEMENT_TYPES or self.increase is True

    @property
    def delta(self) -> Decimal:
        return self.quantity if self.is_incoming else -self.quantity


def post_movement(
    *,
    item_id: uuid.UUID,
    movement_type: str,
    quantity: Decimal,
    actor_id: uuid.UUID,
    increase: bool | None = None,
    unit_price: Decimal | None = None,
    reason: str = "",
    reference: str = "",
    issued_to_staff_id: uuid.UUID | None = None,
    transfer_id: uuid.UUID | None = None,
    purchase_order_item_id: uuid.UUID | None = None,
    request_key: str | None = None,
    is_opening: bool = False,
) -> StockMovement:
    """Record one movement and move the item's balance and average cost with it.

    With a ``request_key`` already used for this item and type, the first movement is returned.
    The caller audits the movement. A caller that passes a key uses `record_posting` instead,
    which says whether the movement is new, so that a replay is not audited again.
    """
    movement, _ = record_posting(
        Posting(
            item_id=item_id,
            movement_type=movement_type,
            quantity=quantity,
            actor_id=actor_id,
            increase=increase,
            unit_price=unit_price,
            reason=reason,
            reference=reference,
            issued_to_staff_id=issued_to_staff_id,
            transfer_id=transfer_id,
            purchase_order_item_id=purchase_order_item_id,
            request_key=request_key,
            is_opening=is_opening,
        )
    )
    return movement


def issue_stock(
    *,
    tenant_id: uuid.UUID,
    item_id: uuid.UUID,
    quantity: Decimal,
    actor_id: uuid.UUID,
    issued_to_staff_id: uuid.UUID | None = None,
    reference: str = "",
    request_key: str | None = None,
) -> StockMovement:
    """Take stock out for a staff member or for the record ``reference`` names.

    The caller audits the movement; one that passes a key uses `record_posting` instead, so that
    a replay is not audited again.
    """
    if not StockItem.objects.alive().filter(tenant_id=tenant_id, pk=item_id).exists():
        raise DomainRuleViolation({"stock_item_id": UNKNOWN_ITEM})
    return post_movement(
        item_id=item_id,
        movement_type=StockMovementType.ISSUE_OUT,
        quantity=quantity,
        actor_id=actor_id,
        issued_to_staff_id=issued_to_staff_id,
        reference=reference,
        request_key=request_key,
    )


def transfer_stock(
    *,
    from_item_id: uuid.UUID,
    to_item_id: uuid.UUID,
    quantity: Decimal,
    actor_id: uuid.UUID,
    reason: str = "",
    request_key: str | None = None,
) -> tuple[StockMovement, StockMovement]:
    """Move stock to the same item on another campus: the outgoing row, then the incoming.

    The caller audits both movements; one that passes a key uses `record_transfer` instead, so
    that a replay is not audited again.
    """
    outgoing, incoming, _ = record_transfer(
        from_item_id=from_item_id,
        to_item_id=to_item_id,
        quantity=quantity,
        actor_id=actor_id,
        reason=reason,
        request_key=request_key,
    )
    return outgoing, incoming


@transaction.atomic
def record_posting(
    posting: Posting, *, refuse_used_key: bool = False
) -> tuple[StockMovement, bool]:
    """`post_movement`, and whether the movement is new: the caller audits only a new one.

    ``refuse_used_key`` is for a request that posts one movement: its key may not be on any other
    movement of the school. A caller that posts several lines puts one key on all of them.
    """
    _assert_well_formed(posting)
    staff_id = posting.issued_to_staff_id
    staff = lock_staff_if_exists(staff_id) if staff_id is not None else None
    item = lock_items(posting.item_id).get(posting.item_id)
    if item is None:
        raise DomainRuleViolation({"stock_item_id": UNKNOWN_ITEM})
    if (earlier := _earlier_movement(posting)) is not None:
        return earlier, False
    if refuse_used_key:
        _assert_key_unused(posting.request_key)

    # Only now: a retry is answered although the staff member was deleted meanwhile.
    if staff_id is not None and staff is None:
        raise DomainRuleViolation({"issued_to_staff_id": UNKNOWN_STAFF})
    if staff is not None and posting.movement_type == StockMovementType.ISSUE_OUT:
        assert_can_receive(staff, field="issued_to_staff_id")
    if posting.movement_type in NEW_STOCK_TYPES:
        _assert_takes_stock(item, field="stock_item_id")
    balance_before = item.current_quantity
    balance = balance_before + posting.delta
    if balance < 0:
        raise DomainRuleViolation({"quantity": f"Only {balance_before} {item.unit} in stock."})
    if balance > MONEY_MAX:
        raise DomainRuleViolation({"quantity": f"The balance cannot be above {MONEY_MAX}."})

    price = quantize_money(posting.unit_price) if posting.unit_price is not None else None
    average = _average_after(item, quantity=posting.quantity, price=price)
    movement = StockMovement.objects.create(
        tenant_id=item.tenant_id,
        stock_item=item,
        movement_type=posting.movement_type,
        quantity=posting.quantity,
        quantity_delta=posting.delta,
        unit_cost=price if price is not None else item.unit_cost,
        average_cost_after=average,
        balance_after=balance,
        transfer_id=posting.transfer_id,
        purchase_order_item_id=posting.purchase_order_item_id,
        issued_to_staff=staff,
        reference=posting.reference,
        reason=posting.reason,
        is_opening=posting.is_opening,
        request_key=posting.request_key or "",
        # Not the transaction's start: a request that waited for the lock comes second.
        moved_at=timezone.now(),
        created_by=posting.actor_id,
    )
    item.current_quantity = balance
    item.unit_cost = average
    item.updated_by = posting.actor_id
    item.save(update_fields=["current_quantity", "unit_cost", "updated_by", "updated_at"])
    # Correcting an opening cost takes the stock out and puts it back, so nothing ran low.
    if not posting.is_opening and balance_before > item.reorder_level >= balance:
        _notify_reorder(item)
    return movement, True


@transaction.atomic
def record_transfer(
    *,
    from_item_id: uuid.UUID,
    to_item_id: uuid.UUID,
    quantity: Decimal,
    actor_id: uuid.UUID,
    reason: str = "",
    request_key: str | None = None,
) -> tuple[StockMovement, StockMovement, bool]:
    """`transfer_stock`, and whether its movements are new: the caller audits only new ones."""
    if from_item_id == to_item_id:
        raise DomainRuleViolation({"to_item_id": "Choose a different stock item."})
    items = lock_items(from_item_id, to_item_id)
    for field, item_id in (("from_item_id", from_item_id), ("to_item_id", to_item_id)):
        if item_id not in items:
            raise DomainRuleViolation({field: UNKNOWN_ITEM})

    earlier = _earlier_transfer(from_item_id, request_key)
    if earlier is not None:
        outgoing, incoming = earlier
        if (incoming.stock_item_id, incoming.quantity, incoming.reason) != (
            to_item_id,
            quantity,
            reason,
        ):
            raise IdempotencyKeyReused()
        return outgoing, incoming, False
    _assert_key_unused(request_key)

    _assert_transferable(items[from_item_id], items[to_item_id])
    transfer_id = uuid.uuid4()
    outgoing, _ = record_posting(
        Posting(
            item_id=from_item_id,
            movement_type=StockMovementType.TRANSFER_OUT,
            quantity=quantity,
            actor_id=actor_id,
            reason=reason,
            transfer_id=transfer_id,
            request_key=request_key,
        )
    )
    incoming, _ = record_posting(
        Posting(
            item_id=to_item_id,
            movement_type=StockMovementType.TRANSFER_IN,
            quantity=quantity,
            actor_id=actor_id,
            unit_price=outgoing.unit_cost,
            reason=reason,
            transfer_id=transfer_id,
            request_key=request_key,
        )
    )
    return outgoing, incoming, True


def assert_item_reachable(
    item_id: uuid.UUID,
    *,
    field: str,
    user: RbacUser,
    permissions: tuple[str, str] = (VIEW_KEY, CREATE_KEY),
) -> None:
    """Refuse, as unknown, an item outside the scope of the read or the action key."""
    items = StockItem.objects.alive().filter(pk=item_id)
    for permission in permissions:
        items = scope_queryset(items, user, permission=permission)
    if not items.exists():
        raise DomainRuleViolation({field: UNKNOWN_ITEM})


def lock_items(*item_ids: uuid.UUID) -> dict[uuid.UUID, StockItem]:
    """The items by id, locked in id order; one that does not exist is left out."""
    items = StockItem.objects.alive().filter(pk__in=item_ids).order_by("id")
    return {item.pk: item for item in items.select_for_update(no_key=True)}


def _assert_well_formed(posting: Posting) -> None:
    """Refuse a posting whose fields do not fit its type, before anything is locked."""
    movement_type = posting.movement_type
    is_adjustment = movement_type == StockMovementType.ADJUSTMENT
    if movement_type not in StockMovementType.values:
        raise DomainRuleViolation({"movement_type": "Choose an existing movement type."})
    # A finer quantity would be rounded in each column, and the deltas would miss the balance.
    if posting.quantity <= 0 or posting.quantity != quantize_money(posting.quantity):
        raise DomainRuleViolation({"quantity": MALFORMED_QUANTITY})
    if is_adjustment == (posting.increase is None):
        raise DomainRuleViolation(
            {"increase": "Say whether an adjustment adds or removes stock, and only for one."}
        )
    if posting.is_opening and not is_adjustment:
        raise DomainRuleViolation({"movement_type": "Opening stock is an adjustment."})
    if movement_type in REASON_TYPES and not posting.reason.strip():
        raise DomainRuleViolation({"reason": "Give a reason."})
    if posting.issued_to_staff_id is not None and movement_type not in STAFF_TYPES:
        raise DomainRuleViolation(
            {"issued_to_staff_id": "Only an issue or a return names a staff member."}
        )
    order_line_id = posting.purchase_order_item_id
    if order_line_id is not None and movement_type != StockMovementType.PURCHASE_IN:
        raise DomainRuleViolation(
            {"purchase_order_item_id": "Only a purchase names a purchase order line."}
        )
    if posting.unit_price is None:
        if movement_type == StockMovementType.PURCHASE_IN:
            raise DomainRuleViolation({"unit_price": "Enter the price paid for one unit."})
    elif not ((is_adjustment and posting.increase) or movement_type in NEW_STOCK_TYPES):
        raise DomainRuleViolation({"unit_price": "This movement is valued at the average cost."})
    elif not ZERO <= posting.unit_price <= MONEY_MAX:
        raise DomainRuleViolation({"unit_price": f"Enter a price from 0 to {MONEY_MAX}."})


def _earlier_movement(posting: Posting) -> StockMovement | None:
    """The movement this key already posted for the item, refused if it was another request.

    The row does not say whether a price was given. Without one, its cost is the average it left;
    a retry that drops a price equal to that average is therefore accepted.
    """
    if not posting.request_key:
        return None
    earlier = StockMovement.objects.filter(
        stock_item_id=posting.item_id,
        movement_type=posting.movement_type,
        request_key=posting.request_key,
    ).first()
    if earlier is None:
        return None
    price = posting.unit_price
    cost = earlier.average_cost_after if price is None else quantize_money(price)
    same_request = (
        earlier.quantity_delta == posting.delta
        and earlier.reason == posting.reason
        and earlier.reference == posting.reference
        and earlier.issued_to_staff_id == posting.issued_to_staff_id
        and earlier.transfer_id == posting.transfer_id
        and earlier.purchase_order_item_id == posting.purchase_order_item_id
        and earlier.unit_cost == cost
    )
    if not same_request:
        raise IdempotencyKeyReused()
    return earlier


def _earlier_transfer(
    from_item_id: uuid.UUID, request_key: str | None
) -> tuple[StockMovement, StockMovement] | None:
    if not request_key:
        return None
    outgoing = StockMovement.objects.filter(
        stock_item_id=from_item_id,
        movement_type=StockMovementType.TRANSFER_OUT,
        request_key=request_key,
    ).first()
    if outgoing is None:
        return None
    incoming = StockMovement.objects.get(
        transfer_id=outgoing.transfer_id, movement_type=StockMovementType.TRANSFER_IN
    )
    return outgoing, incoming


def _assert_key_unused(request_key: str | None) -> None:
    """Refuse a key that any movement holds. Call it with the items locked, after the retry
    lookup; two requests that share no item can still use one key at once (ADR-0048)."""
    if request_key and StockMovement.objects.filter(request_key=request_key).exists():
        raise IdempotencyKeyReused()


def _assert_takes_stock(item: StockItem, *, field: str) -> None:
    if item.status != StockItemStatus.ACTIVE:
        raise DomainRuleViolation({field: INACTIVE_ITEM})


def _assert_transferable(source: StockItem, destination: StockItem) -> None:
    """Both rows must be the same item: one non-blank SKU, one unit."""
    if not source.sku:
        raise DomainRuleViolation({"from_item_id": "Give this item an SKU to transfer it."})
    if source.sku.upper() != destination.sku.upper():
        raise DomainRuleViolation({"to_item_id": "Both stock items must have the same SKU."})
    if source.unit != destination.unit:
        raise DomainRuleViolation({"to_item_id": "Both stock items must have the same unit."})
    _assert_takes_stock(destination, field="to_item_id")
    if not destination.campus.is_active:
        raise DomainRuleViolation(
            {"to_item_id": f"Campus '{destination.campus.name}' is inactive."}
        )


def _average_after(item: StockItem, *, quantity: Decimal, price: Decimal | None) -> Decimal | None:
    """The moving average after stock came in at ``price``; without a price it stays."""
    if price is None:
        return item.unit_cost
    held = item.current_quantity
    if held == 0 or item.unit_cost is None:
        return price
    return quantize_money((held * item.unit_cost + quantity * price) / (held + quantity))


def _notify_reorder(item: StockItem) -> None:
    """Tell who watches the store at the item's campus; a failed notice never undoes the stock."""
    with log_failed_notice(logger, notifications.STOCK_REORDER, item.pk):
        keepers = holders_reaching_campus(
            VIEW_KEY, tenant_id=item.tenant_id, campus_id=item.campus_id
        )
        if not keepers:
            return
        notify(
            notifications.STOCK_REORDER,
            tenant_id=item.tenant_id,
            recipients=[Recipient(user_id=pk) for pk in keepers],
            context={
                "item.name": item.name,
                "item.quantity": str(item.current_quantity),
                "item.reorder_level": str(item.reorder_level),
                "item.unit": item.unit,
            },
            source_type="stock_item",
            source_id=item.pk,
        )
