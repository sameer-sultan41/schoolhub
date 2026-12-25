"""Stock adjustments and write-offs: one user requests, another decides.

Lock order: the adjustment, then its stock item, which the stock ledger locks.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Iterable
from decimal import Decimal
from typing import NamedTuple

from django.db import transaction
from django.db.models import QuerySet
from django.shortcuts import get_object_or_404
from django.utils import timezone

from apps.inventory_assets import notifications
from apps.inventory_assets.models import (
    StockAdjustment,
    StockAdjustmentKind,
    StockAdjustmentStatus,
    StockAudit,
    StockItem,
    StockMovementType,
)
from apps.inventory_assets.notices import log_failed_notice
from apps.inventory_assets.stock_movements.services import UNKNOWN_ITEM, post_movement
from core.api.exceptions import DomainRuleViolation
from core.money import quantize_money
from core.notifications.services import Recipient, notify
from core.rbac.permissions import holders_reaching_campus

logger = logging.getLogger(__name__)

VIEW_KEY = "inventory.stock-adjustment.view"
REQUEST_KEY = "inventory.stock-movement.adjust"
DECIDE_KEY = "inventory.stock-adjustment.approve"


@transaction.atomic
def request_adjustment(
    *,
    tenant_id: uuid.UUID,
    item_id: uuid.UUID,
    kind: str,
    quantity_delta: Decimal,
    reason: str,
    requested_by: uuid.UUID,
) -> StockAdjustment:
    """Record a pending change of an item's balance and tell who may approve it.

    It reserves no stock and does not check the balance; the approval does. The caller checks
    that the user may reach the item, and audits the returned row.
    """
    _assert_well_formed(kind=kind, quantity_delta=quantity_delta, reason=reason)
    # Locked, so that no unit edit passes between this read and the insert.
    items = StockItem.objects.alive().select_for_update(no_key=True)
    item = items.filter(tenant_id=tenant_id, pk=item_id).first()
    if item is None:
        raise DomainRuleViolation({"stock_item_id": UNKNOWN_ITEM})
    adjustment = _pending(
        item, kind=kind, quantity_delta=quantity_delta, reason=reason, requested_by=requested_by
    )
    adjustment.save(force_insert=True)
    _notify(notifications.ADJUSTMENT_REQUEST, adjustment)
    return adjustment


class CountedDifference(NamedTuple):
    stock_item: StockItem
    quantity_delta: Decimal
    reason: str


@transaction.atomic
def request_audit_adjustments(
    audit: StockAudit, differences: Iterable[CountedDifference], *, requested_by: uuid.UUID
) -> int:
    """Record one pending adjustment per difference in one insert; the number recorded.

    The caller locks the items. It sends no notice: closing an audit sends one for all of them.
    """
    kind = StockAdjustmentKind.ADJUSTMENT
    rows = []
    for item, delta, reason in differences:
        _assert_well_formed(kind=kind, quantity_delta=delta, reason=reason)
        row = _pending(
            item, kind=kind, quantity_delta=delta, reason=reason, requested_by=requested_by
        )
        row.stock_audit = audit
        rows.append(row)
    return len(StockAdjustment.objects.bulk_create(rows))


def _assert_well_formed(*, kind: str, quantity_delta: Decimal, reason: str) -> None:
    if kind not in StockAdjustmentKind.values:
        raise DomainRuleViolation({"kind": "Choose an existing kind."})
    if quantity_delta == 0 or quantity_delta != quantize_money(quantity_delta):
        raise DomainRuleViolation(
            {"quantity_delta": "Enter a change other than zero with at most two decimals."}
        )
    if kind == StockAdjustmentKind.WRITE_OFF and quantity_delta > 0:
        raise DomainRuleViolation({"quantity_delta": "A write-off must reduce the stock."})
    if not reason.strip():
        raise DomainRuleViolation({"reason": "Give a reason."})


def _pending(
    item: StockItem, *, kind: str, quantity_delta: Decimal, reason: str, requested_by: uuid.UUID
) -> StockAdjustment:
    """An unsaved adjustment that waits for a decision."""
    return StockAdjustment(
        tenant_id=item.tenant_id,
        stock_item=item,
        kind=kind,
        quantity_delta=quantity_delta,
        reason=reason,
        requested_by=requested_by,
        created_by=requested_by,
        updated_by=requested_by,
    )


def lock_adjustment(
    adjustments: QuerySet[StockAdjustment], adjustment_id: uuid.UUID
) -> StockAdjustment:
    """The row as it is once locked; 404 when it is not in ``adjustments``."""
    locked = adjustments.select_for_update(of=("self",), no_key=True)
    return get_object_or_404(locked, pk=adjustment_id)


@transaction.atomic
def approve_adjustment(adjustment: StockAdjustment, *, actor_id: uuid.UUID) -> StockAdjustment:
    """Post the adjustment's movement; too little stock leaves it pending.

    The caller holds the row lock from `lock_adjustment`: it is what stops a second decision.
    """
    _assert_decidable(adjustment, actor_id=actor_id)
    is_write_off = adjustment.kind == StockAdjustmentKind.WRITE_OFF
    movement = post_movement(
        item_id=adjustment.stock_item_id,
        movement_type=(
            StockMovementType.WRITE_OFF if is_write_off else StockMovementType.ADJUSTMENT
        ),
        quantity=abs(adjustment.quantity_delta),
        increase=None if is_write_off else adjustment.quantity_delta > 0,
        actor_id=actor_id,
        reason=adjustment.reason,
        reference=str(adjustment.pk),
    )
    adjustment.movement = movement
    adjustment.stock_item = movement.stock_item  # Carries the new balance.
    return _decide(adjustment, StockAdjustmentStatus.APPROVED, actor_id=actor_id)


@transaction.atomic
def reject_adjustment(
    adjustment: StockAdjustment, *, actor_id: uuid.UUID, note: str
) -> StockAdjustment:
    """Close an adjustment without moving stock.

    The caller holds the row lock from `lock_adjustment`: it is what stops a second decision.
    """
    _assert_decidable(adjustment, actor_id=actor_id)
    if not note.strip():
        raise DomainRuleViolation({"decision_note": "Say why it is rejected."})
    adjustment.decision_note = note
    return _decide(adjustment, StockAdjustmentStatus.REJECTED, actor_id=actor_id)


def _assert_decidable(adjustment: StockAdjustment, *, actor_id: uuid.UUID) -> None:
    if adjustment.status != StockAdjustmentStatus.PENDING:
        raise DomainRuleViolation({"status": f"This adjustment is already {adjustment.status}."})
    if adjustment.requested_by == actor_id:
        raise DomainRuleViolation(
            {"decided_by": "The user who requested an adjustment cannot decide it."}
        )


def _decide(adjustment: StockAdjustment, status: str, *, actor_id: uuid.UUID) -> StockAdjustment:
    adjustment.status = status
    adjustment.decided_by = adjustment.updated_by = actor_id
    adjustment.decided_at = timezone.now()
    adjustment.save(
        update_fields=[
            "status",
            "decided_by",
            "decided_at",
            "decision_note",
            "movement",
            "updated_by",
            "updated_at",
        ]
    )
    _notify(notifications.ADJUSTMENT_DECISION, adjustment)
    return adjustment


def _notify(event: str, adjustment: StockAdjustment) -> None:
    """Tell the other approvers of a request, or the requester of a decision.

    A failed notice never undoes the change.
    """
    item = adjustment.stock_item
    with log_failed_notice(logger, event, adjustment.pk):
        user_ids = [adjustment.requested_by]
        if event == notifications.ADJUSTMENT_REQUEST:
            approvers = holders_reaching_campus(
                DECIDE_KEY, tenant_id=item.tenant_id, campus_id=item.campus_id
            )
            user_ids = [pk for pk in approvers if pk != adjustment.requested_by]
        if not user_ids:
            return
        notify(
            event,
            tenant_id=item.tenant_id,
            recipients=[Recipient(user_id=pk) for pk in user_ids],
            context={
                "adjustment.quantity": f"{adjustment.quantity_delta:+.2f}",
                "adjustment.status": str(adjustment.status),
                "item.name": item.name,
                "item.unit": item.unit,
            },
            source_type="stock_adjustment",
            source_id=adjustment.pk,
        )
