"""Stock audits: count the stock of a campus and turn each difference into an adjustment.

Closing never sets a balance. A count is compared with the balance of the moment it was entered,
and only that difference is requested, so stock moved after the count is kept (ADR-0048).

Lock order: the audit, then its stock items.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Sequence
from decimal import Decimal
from typing import Any, NamedTuple

from django.contrib.auth.base_user import AbstractBaseUser
from django.db import transaction
from django.db.models import Count, F, Q, QuerySet
from django.shortcuts import get_object_or_404
from django.utils import timezone

from apps.inventory_assets import notifications
from apps.inventory_assets.constraints import refuse_duplicate
from apps.inventory_assets.models import (
    StockAdjustment,
    StockAdjustmentStatus,
    StockAudit,
    StockAuditItem,
    StockAuditStatus,
    StockItem,
    StockItemStatus,
)
from apps.inventory_assets.notices import log_failed_notice
from apps.inventory_assets.references import assert_campus_usable, assert_category_usable
from apps.inventory_assets.stock_adjustments.services import (
    CountedDifference,
    other_approvers,
    request_audit_adjustments,
)
from apps.inventory_assets.stock_movements.services import LISTED_TWICE, UNKNOWN_ITEM, lock_items
from core.api.exceptions import DomainRuleViolation
from core.money import quantize_money
from core.notifications.services import Recipient, notify

logger = logging.getLogger(__name__)

VIEW_KEY = "inventory.stock-audit.view"
CREATE_KEY = "inventory.stock-audit.create"
UPDATE_KEY = "inventory.stock-audit.update"

MAX_LINES = 200

NOTHING_TO_COUNT = "There are no stock items to count here."
ITEMS_BEING_COUNTED = (
    "An open stock audit already covers some of these items. Close or cancel it first."
)
ALREADY_OPEN = "This campus and category already have an open stock audit."
NOT_ON_SHEET = "This item is not on the audit."
MALFORMED_COUNT = "Enter a quantity of zero or more with at most two decimals."
ADJUSTMENT_PENDING = "This item has a pending adjustment. Have it approved or rejected first."
NOTHING_COUNTED = "Count at least one item, or cancel the audit."


class CountLine(NamedTuple):
    stock_item_id: uuid.UUID
    counted_quantity: Decimal | None  # None clears the count.
    note: str | None = None  # None keeps the note.


class CountChanges(NamedTuple):
    """The changed lines of one entry, as the audit log stores them."""

    before: list[dict[str, Any]]
    after: list[dict[str, Any]]


def with_progress(audits: QuerySet[StockAudit]) -> QuerySet[StockAudit]:
    """``audits`` with the names and counts the serializer shows."""
    expected = F("items__expected_quantity")
    differs = Q(items__counted_quantity__lt=expected) | Q(items__counted_quantity__gt=expected)
    return audits.select_related("campus", "asset_category").annotate(
        item_count=Count("items"),
        counted_count=Count("items", filter=Q(items__counted_quantity__isnull=False)),
        variance_count=Count("items", filter=differs),
    )


@transaction.atomic
def start_audit(
    *,
    user: AbstractBaseUser,
    tenant_id: uuid.UUID,
    campus_id: uuid.UUID,
    asset_category_id: uuid.UUID | None = None,
) -> StockAudit:
    """Open an audit with one line per item to count; later items do not join it."""
    assert_campus_usable(campus_id, user=user, permission=CREATE_KEY)
    if asset_category_id is not None:
        assert_category_usable(asset_category_id)
    to_count = StockItem.objects.alive().filter(
        Q(status=StockItemStatus.ACTIVE) | ~Q(current_quantity=0), campus_id=campus_id
    )
    if asset_category_id is not None:
        to_count = to_count.filter(asset_category_id=asset_category_id)
    # The lock makes a second start wait here, then find these items on the first audit.
    items = lock_items(*to_count.values_list("pk", flat=True))
    if not items:
        raise DomainRuleViolation({"campus_id": NOTHING_TO_COUNT})
    being_counted = StockAuditItem.objects.filter(
        stock_item_id__in=items, stock_audit__status=StockAuditStatus.COUNTING
    )
    if being_counted.exists():
        raise DomainRuleViolation({"campus_id": ITEMS_BEING_COUNTED})
    stamps = {"tenant_id": tenant_id, "created_by": user.pk, "updated_by": user.pk}
    with refuse_duplicate("stock_audits_one_open", field="campus_id", message=ALREADY_OPEN):
        audit = StockAudit.objects.create(
            campus_id=campus_id, asset_category_id=asset_category_id, **stamps
        )
    StockAuditItem.objects.bulk_create(
        StockAuditItem(stock_audit=audit, stock_item=item, **stamps) for item in items.values()
    )
    return audit


def lock_audit(audits: QuerySet[StockAudit], audit_id: uuid.UUID) -> StockAudit:
    """The row as it is once locked; 404 when it is not in ``audits``."""
    locked = audits.select_for_update(of=("self",), no_key=True)
    return get_object_or_404(locked, pk=audit_id)


@transaction.atomic
def enter_counts(
    audit: StockAudit, *, lines: Sequence[CountLine], actor_id: uuid.UUID
) -> CountChanges:
    """Store counts on a locked audit, all or none, each with the balance of this moment.

    A line that repeats its stored count keeps the balance it was compared with: a retry must
    not take the balance again after stock was issued.
    """
    _assert_counting(audit)
    if not lines:
        raise DomainRuleViolation({"items": "List at least one item."})
    sheet = {
        row.stock_item_id: row
        for row in audit.items.filter(stock_item_id__in=[line.stock_item_id for line in lines])
    }
    _assert_lines(lines, sheet)
    recounted = [
        line.stock_item_id
        for line in lines
        if line.counted_quantity is not None
        and line.counted_quantity != sheet[line.stock_item_id].counted_quantity
    ]
    items = lock_items(*recounted)
    _assert_live(lines, set(recounted) - items.keys())
    _assert_no_pending_adjustment(lines, recounted)

    now = timezone.now()
    changed: list[StockAuditItem] = []
    changes = CountChanges(before=[], after=[])
    for line in lines:
        row = sheet[line.stock_item_id]
        before = _logged(row)
        if line.counted_quantity is None:
            row.expected_quantity = row.counted_quantity = row.counted_at = None
        elif line.stock_item_id in items:
            row.expected_quantity = items[line.stock_item_id].current_quantity
            row.counted_quantity = line.counted_quantity
            row.counted_at = now
        if line.note is not None:
            row.note = line.note
        after = _logged(row)
        if after != before:
            row.updated_by, row.updated_at = actor_id, now
            changed.append(row)
            changes.before.append(before)
            changes.after.append(after)
    StockAuditItem.objects.bulk_update(
        changed,
        [
            "expected_quantity",
            "counted_quantity",
            "counted_at",
            "note",
            "updated_by",
            "updated_at",
        ],
    )
    return changes


@transaction.atomic
def close_audit(audit: StockAudit, *, actor_id: uuid.UUID) -> int:
    """Close a locked audit and request its differences; how many adjustments that made.

    No balance changes here: another user approves each adjustment. Refused when there are
    differences and nobody else can approve them; the audit then stays open.
    """
    _assert_counting(audit)
    counted = list(audit.items.filter(counted_quantity__isnull=False).select_related("stock_item"))
    if not counted:
        raise DomainRuleViolation({"items": NOTHING_COUNTED})
    differences = [
        CountedDifference(
            row.stock_item,
            row.variance,
            f"Stock audit: expected {row.expected_quantity}, counted {row.counted_quantity}.",
        )
        for row in counted
        if row.variance
    ]
    # A unit edit must see the count, or the adjustment that replaces it.
    lock_items(*(difference.stock_item.pk for difference in differences))
    approvers: list[uuid.UUID] = []
    if differences:
        approvers = other_approvers(
            tenant_id=audit.tenant_id, campus_id=audit.campus_id, requested_by=actor_id
        )
    _finish(audit, StockAuditStatus.CLOSED, actor_id=actor_id)
    requested = request_audit_adjustments(audit, differences, requested_by=actor_id)
    if requested:
        _notify_approvers(audit, requested, approvers=approvers)
    return requested


def cancel_audit(audit: StockAudit, *, actor_id: uuid.UUID) -> StockAudit:
    """End a locked audit without adjustments; its counts stay readable."""
    _assert_counting(audit)
    return _finish(audit, StockAuditStatus.CANCELED, actor_id=actor_id)


def _assert_counting(audit: StockAudit) -> None:
    if audit.status != StockAuditStatus.COUNTING:
        raise DomainRuleViolation({"status": f"This audit is already {audit.status}."})


def _assert_lines(lines: Sequence[CountLine], sheet: dict[uuid.UUID, StockAuditItem]) -> None:
    seen: set[uuid.UUID] = set()
    for index, line in enumerate(lines):
        if line.stock_item_id not in sheet:
            raise DomainRuleViolation({f"items.{index}.stock_item_id": NOT_ON_SHEET})
        if line.stock_item_id in seen:
            raise DomainRuleViolation({f"items.{index}.stock_item_id": LISTED_TWICE})
        seen.add(line.stock_item_id)
        counted = line.counted_quantity
        if counted is not None and (counted < 0 or counted != quantize_money(counted)):
            raise DomainRuleViolation({f"items.{index}.counted_quantity": MALFORMED_COUNT})


def _assert_live(lines: Sequence[CountLine], missing: set[uuid.UUID]) -> None:
    for index, line in enumerate(lines):
        if line.stock_item_id in missing:
            raise DomainRuleViolation({f"items.{index}.stock_item_id": UNKNOWN_ITEM})


def _assert_no_pending_adjustment(
    lines: Sequence[CountLine], recounted: Sequence[uuid.UUID]
) -> None:
    """A pending write-off explains the shortage already; a count would remove it twice."""
    pending = set(
        StockAdjustment.objects.alive()
        .filter(stock_item_id__in=recounted, status=StockAdjustmentStatus.PENDING)
        .values_list("stock_item_id", flat=True)
    )
    for index, line in enumerate(lines):
        if line.stock_item_id in pending:
            raise DomainRuleViolation({f"items.{index}.counted_quantity": ADJUSTMENT_PENDING})


def _logged(row: StockAuditItem) -> dict[str, Any]:
    counted = row.counted_quantity
    return {
        "stock_item_id": str(row.stock_item_id),
        "counted_quantity": None if counted is None else f"{counted:.2f}",
        "note": row.note,
    }


def _finish(audit: StockAudit, status: str, *, actor_id: uuid.UUID) -> StockAudit:
    audit.status = status
    audit.closed_at = timezone.now()
    audit.closed_by = audit.updated_by = actor_id
    audit.save(update_fields=["status", "closed_at", "closed_by", "updated_by", "updated_at"])
    return audit


def _notify_approvers(
    audit: StockAudit, adjustment_count: int, *, approvers: list[uuid.UUID]
) -> None:
    """One notice for all differences. A failure is logged and does not undo the close."""
    with log_failed_notice(logger, notifications.STOCK_AUDIT_CLOSED, audit.pk):
        notify(
            notifications.STOCK_AUDIT_CLOSED,
            tenant_id=audit.tenant_id,
            recipients=[Recipient(user_id=pk) for pk in approvers],
            context={
                "audit.adjustment_count": adjustment_count,
                "campus.name": audit.campus.name,
            },
            source_type="stock_audit",
            source_id=audit.pk,
        )
