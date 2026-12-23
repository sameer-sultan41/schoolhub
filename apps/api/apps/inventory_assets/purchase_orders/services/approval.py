"""Moving a purchase order from draft to ordered: submission, decision, placing, canceling."""

from __future__ import annotations

import logging
import uuid
from decimal import Decimal
from typing import Any

from django.db import transaction
from django.db.models import QuerySet, prefetch_related_objects
from django.utils import timezone

from apps.inventory_assets.models import PurchaseOrder, PurchaseOrderStatus
from apps.inventory_assets.notices import log_failed_notice
from apps.inventory_assets.notifications import PO_APPROVAL_REQUEST, PO_DECISION
from apps.inventory_assets.purchase_orders.services.drafts import (
    OrderUpdate,
    assert_order_usable,
    lock_order,
    order_lines,
)
from apps.inventory_assets.services import resolve_supplier
from apps.inventory_assets.settings.services import (
    PO_APPROVE_KEY,
    ApprovalTier,
    InventorySettings,
    inventory_settings,
    tier_from,
    tier_state,
)
from core.api.exceptions import DomainRuleViolation
from core.notifications.services import Recipient, notify
from core.rbac.permissions import RbacUser, holders_reaching_campus

logger = logging.getLogger(__name__)

CANCELABLE = (
    PurchaseOrderStatus.DRAFT,
    PurchaseOrderStatus.PENDING_APPROVAL,
    PurchaseOrderStatus.APPROVED,
    PurchaseOrderStatus.ORDERED,
)

SUBMIT_NOT_DRAFT = "Only a draft can be submitted."
NOT_PENDING = "Only an order pending approval can be approved or rejected."
NOT_APPROVED = "Only an approved order can be placed."
NOT_CANCELABLE = "This order can no longer be canceled."
NO_LINES = "Add at least one line before submitting the order."
TIERS_MALFORMED = (
    "The approval tiers in the inventory settings cannot be used. Have an administrator "
    "correct them, then submit the order."
)
ORDER_TIER_MALFORMED = (
    "The approval tier of this order cannot be used. Reject the order, have the approval "
    "settings corrected and submit it again."
)
NOBODY_CAN_APPROVE = "Nobody else can approve this order. Have an administrator name an approver."
OWN_ORDER = "Someone other than the order's creator and submitter must decide on it."
NOT_IN_TIER = "Your role may not approve an order of this total on this campus."


@transaction.atomic
def submit_order(
    orders: QuerySet[PurchaseOrder], order_id: uuid.UUID, *, user: RbacUser
) -> OrderUpdate:
    """Send a draft for approval, or approve it at once when its total is within the limit."""
    order = lock_order(orders, order_id)
    _assert_status(order, PurchaseOrderStatus.DRAFT, refusal=SUBMIT_NOT_DRAFT)
    if not order.lines.exists():
        raise DomainRuleViolation({"lines": NO_LINES})
    assert_order_usable(order, user=user)

    now = timezone.now()
    submission = {"submitted_by": user.pk, "submitted_at": now, "decision_note": ""}
    config = inventory_settings()
    # A limit of 0 switches auto-approval off, also for an order that costs nothing.
    if 0 < config.po_auto_approve_limit >= order.total_amount:
        update = _change(
            order,
            user,
            status=PurchaseOrderStatus.APPROVED,
            auto_approved=True,
            approved_at=now,
            **submission,
        )
        _notify_decision(order, outcome="approved automatically", actor_id=user.pk)
        return update

    if config.po_approval_tiers_malformed:
        raise DomainRuleViolation({"approval_tier": TIERS_MALFORMED})
    tier = matching_tier(order.total_amount, config)
    update = _change(
        order,
        user,
        status=PurchaseOrderStatus.PENDING_APPROVAL,
        approval_tier=None if tier is None else tier_state(tier),
        **submission,
    )
    approvers = eligible_approvers(order)
    if not approvers:
        raise DomainRuleViolation({"approval_tier": NOBODY_CAN_APPROVE})
    _notify(
        PO_APPROVAL_REQUEST,
        order,
        user_ids=approvers,
        status_text=order.get_status_display().lower(),
    )
    return update


@transaction.atomic
def approve_order(
    orders: QuerySet[PurchaseOrder], order_id: uuid.UUID, *, user: RbacUser
) -> OrderUpdate:
    order = lock_order(orders, order_id)
    _assert_status(order, PurchaseOrderStatus.PENDING_APPROVAL, refusal=NOT_PENDING)
    if order.approval_tier is not None and tier_from(order.approval_tier) is None:
        raise DomainRuleViolation({"approval_tier": ORDER_TIER_MALFORMED})
    _assert_not_own(order, user)
    if user.pk not in eligible_approvers(order):
        raise DomainRuleViolation({"approved_by": NOT_IN_TIER})
    update = _change(
        order,
        user,
        status=PurchaseOrderStatus.APPROVED,
        approved_by=user.pk,
        approved_at=timezone.now(),
    )
    _notify_decision(order, outcome="approved", actor_id=user.pk)
    return update


@transaction.atomic
def reject_order(
    orders: QuerySet[PurchaseOrder], order_id: uuid.UUID, *, note: str, user: RbacUser
) -> OrderUpdate:
    """Return the order to draft with the note.

    It commits no money, so a holder of the approve key needs no role of the order's tier. That
    is also the way out when the tier's role was deleted.
    """
    order = lock_order(orders, order_id)
    _assert_status(order, PurchaseOrderStatus.PENDING_APPROVAL, refusal=NOT_PENDING)
    _assert_not_own(order, user)
    told = _parties(order)
    update = _change(
        order,
        user,
        status=PurchaseOrderStatus.DRAFT,
        submitted_by=None,
        submitted_at=None,
        approval_tier=None,
        decision_note=note,
    )
    _notify_decision(order, outcome="returned to draft", actor_id=user.pk, parties=told)
    return update


@transaction.atomic
def place_order(
    orders: QuerySet[PurchaseOrder], order_id: uuid.UUID, *, user: RbacUser
) -> OrderUpdate:
    """Record that an approved order was sent to its supplier, today in the school's zone."""
    order = lock_order(orders, order_id)
    _assert_status(order, PurchaseOrderStatus.APPROVED, refusal=NOT_APPROVED)
    resolve_supplier(tenant_id=order.tenant_id, supplier_id=order.supplier_id)
    return _change(
        order,
        user,
        status=PurchaseOrderStatus.ORDERED,
        order_date=order.tenant.local_date(),
        ordered_at=timezone.now(),
    )


@transaction.atomic
def cancel_order(
    orders: QuerySet[PurchaseOrder], order_id: uuid.UUID, *, reason: str, user: RbacUser
) -> OrderUpdate:
    """Cancel an order nothing was received for; its submission and approval stay on it."""
    order = lock_order(orders, order_id)
    _assert_status(order, *CANCELABLE, refusal=NOT_CANCELABLE)
    return _change(order, user, status=PurchaseOrderStatus.CANCELED, cancel_reason=reason)


def matching_tier(total: Decimal, settings: InventorySettings) -> ApprovalTier | None:
    """The first tier that covers ``total``; None when the school has no tiers."""
    for tier in settings.po_approval_tiers:
        if tier.up_to is None or total <= tier.up_to:
            return tier
    return None


def eligible_approvers(order: PurchaseOrder) -> list[uuid.UUID]:
    """Who may approve a submitted order now, by the tier stored on it. One query."""
    role_ids: tuple[uuid.UUID, ...] | None = None
    if order.approval_tier is not None:
        tier = tier_from(order.approval_tier)
        role_ids = () if tier is None else tier.role_ids
    holders = holders_reaching_campus(
        PO_APPROVE_KEY,
        tenant_id=order.tenant_id,
        campus_id=order.campus_id,
        role_ids=role_ids,
    )
    parties = _parties(order)
    return [user_id for user_id in holders if user_id not in parties]


def _parties(order: PurchaseOrder) -> list[uuid.UUID]:
    """The creator and the submitter, once each."""
    people = (order.created_by, order.submitted_by)
    return list(dict.fromkeys(user_id for user_id in people if user_id is not None))


def _assert_status(order: PurchaseOrder, *allowed: PurchaseOrderStatus, refusal: str) -> None:
    if order.status not in allowed:
        raise DomainRuleViolation({"status": refusal})


def _assert_not_own(order: PurchaseOrder, user: RbacUser) -> None:
    if user.pk in _parties(order):
        raise DomainRuleViolation({"approved_by": OWN_ORDER})


def _change(order: PurchaseOrder, user: RbacUser, **values: Any) -> OrderUpdate:
    before = {field: getattr(order, field) for field in values}
    after = {field: value for field, value in values.items() if value != before[field]}
    for field, value in after.items():
        setattr(order, field, value)
    order.updated_by = user.pk
    order.save(update_fields=[*after, "updated_by", "updated_at"])
    prefetch_related_objects([order], order_lines())
    return OrderUpdate(order, {field: before[field] for field in after}, after)


def _notify_decision(
    order: PurchaseOrder,
    *,
    outcome: str,
    actor_id: uuid.UUID,
    parties: list[uuid.UUID] | None = None,
) -> None:
    """Tell the creator and the submitter; ``parties`` when the order no longer names them."""
    told = [pk for pk in parties or _parties(order) if pk != actor_id]
    _notify(PO_DECISION, order, user_ids=told, status_text=outcome)


def _notify(
    event: str, order: PurchaseOrder, *, user_ids: list[uuid.UUID], status_text: str
) -> None:
    if not user_ids:
        return
    with log_failed_notice(logger, event, order.pk):
        notify(
            event,
            tenant_id=order.tenant_id,
            recipients=[Recipient(user_id=user_id) for user_id in user_ids],
            context={
                "order.number": order.po_no,
                "order.supplier": order.supplier.name,
                "order.total": str(order.total_amount),
                "order.status": status_text,
            },
            source_type="purchase_order",
            source_id=order.pk,
        )
