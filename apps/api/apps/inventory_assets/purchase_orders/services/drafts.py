"""Writing a purchase order while it is a draft: its lines, totals and number."""

from __future__ import annotations

import uuid
from collections.abc import Collection, Iterable, Mapping, Sequence
from decimal import Decimal
from typing import Any, NamedTuple

from django.contrib.auth.base_user import AbstractBaseUser
from django.db import transaction
from django.db.models import Prefetch, QuerySet, prefetch_related_objects
from rest_framework.generics import get_object_or_404

from apps.inventory_assets.constraints import refuse_duplicate
from apps.inventory_assets.models import (
    MAX_ASSET_LINE_QUANTITY,
    AssetCategory,
    PurchaseOrder,
    PurchaseOrderItem,
    PurchaseOrderItemType,
    PurchaseOrderStatus,
    StockItem,
    StockItemStatus,
)
from apps.inventory_assets.numbering import allocate_unused
from apps.inventory_assets.references import UNKNOWN_CATEGORY, assert_campus_usable
from apps.inventory_assets.services import resolve_supplier
from apps.inventory_assets.settings.services import (
    UNKNOWN_EXPENSE_CATEGORY,
    inventory_settings,
    is_usable_expense_category,
)
from apps.inventory_assets.stock_movements.services import LISTED_TWICE, UNKNOWN_ITEM
from core.api.exceptions import DomainRuleViolation
from core.money import MONEY_MAX, ZERO, quantize_money

VIEW_KEY = "inventory.purchase-order.view"
CREATE_KEY = "inventory.purchase-order.create"
UPDATE_KEY = "inventory.purchase-order.update"

MAX_LINES = 100

# The caller typed no number, so it is not theirs to correct.
ALLOCATED_NO_TAKEN = "The next order number was just taken by another order. Try again."
NOT_DRAFT = "Only a draft can be changed."
ITEMS_NOT_ON_CAMPUS = (
    "The order has stock items that are not active on this campus. Replace those lines too."
)
STOCK_ITEM_ON_ASSET_LINE = "An asset line names no stock item."
CATEGORY_ON_STOCK_LINE = "A stock item line names no category."
DESCRIPTION_ON_STOCK_LINE = "A stock item line has no description."
NO_DESCRIPTION = "Describe the asset to buy."
ASSET_QUANTITY = f"Order a whole number of assets from 1 to {MAX_ASSET_LINE_QUANTITY}."
LINE_TOO_LARGE = f"A line total cannot be above {MONEY_MAX}."
TOTAL_TOO_LARGE = f"An order total cannot be above {MONEY_MAX}."


class Line(NamedTuple):
    """What the keeper enters for one line; everything else on it is computed."""

    item_type: str
    quantity: Decimal
    unit_price: Decimal
    stock_item_id: uuid.UUID | None = None
    asset_category_id: uuid.UUID | None = None
    description: str = ""


class OrderUpdate(NamedTuple):
    """The order after an update, with the old and new value of what changed, for the audit."""

    order: PurchaseOrder
    before: dict[str, Any]
    after: dict[str, Any]


def order_lines() -> Prefetch:
    return Prefetch(
        "lines", queryset=PurchaseOrderItem.objects.select_related("stock_item", "asset_category")
    )


def lock_order(orders: QuerySet[PurchaseOrder], order_id: uuid.UUID) -> PurchaseOrder:
    """The order from ``orders``, the rows the caller's action reaches; read its status after."""
    return get_object_or_404(orders.select_for_update(of=("self",), no_key=True), pk=order_id)


def assert_status(order: PurchaseOrder, *allowed: PurchaseOrderStatus, refusal: str) -> None:
    if order.status not in allowed:
        raise DomainRuleViolation({"status": refusal})


def change_order(order: PurchaseOrder, user: AbstractBaseUser, **values: Any) -> OrderUpdate:
    """Write ``values`` on a locked order; the result names only the ones that changed."""
    before = {field: getattr(order, field) for field in values}
    after = {field: value for field, value in values.items() if value != before[field]}
    for field, value in after.items():
        setattr(order, field, value)
    order.updated_by = user.pk
    order.save(update_fields=[*after, "updated_by", "updated_at"])
    prefetch_related_objects([order], order_lines())
    return OrderUpdate(order, {field: before[field] for field in after}, after)


@transaction.atomic
def create_draft(
    fields: Mapping[str, Any],
    *,
    lines: Sequence[Line],
    tenant_id: uuid.UUID,
    user: AbstractBaseUser,
) -> PurchaseOrder:
    """A new draft with the next number of the school's pattern."""
    _assert_references_usable(fields, tenant_id=tenant_id, user=user, permission=CREATE_KEY)
    _assert_lines_usable(lines, campus_id=fields["campus_id"])
    order = PurchaseOrder(tenant_id=tenant_id, created_by=user.pk, updated_by=user.pk, **fields)
    _set_totals(order, lines)
    # Last: the counter row stays locked until the transaction ends.
    (order.po_no,) = allocate_unused(
        scope="po_no",
        pattern=inventory_settings().po_no_pattern,
        tenant_id=tenant_id,
        rows=PurchaseOrder.objects.filter(tenant_id=tenant_id),
        field="po_no",
    )
    with refuse_duplicate("purchase_orders_no_unique", field="po_no", message=ALLOCATED_NO_TAKEN):
        order.save(force_insert=True)
    _insert_lines(order, lines, actor_id=user.pk)
    prefetch_related_objects([order], order_lines())
    return order


@transaction.atomic
def update_draft(
    orders: QuerySet[PurchaseOrder],
    order_id: uuid.UUID,
    *,
    changes: Mapping[str, Any],
    lines: Sequence[Line] | None,
    user: AbstractBaseUser,
) -> OrderUpdate:
    """Change a draft found in ``orders``; ``lines``, unless None, replaces all of its lines."""
    order = lock_order(orders, order_id)
    if order.status != PurchaseOrderStatus.DRAFT:
        raise DomainRuleViolation({"status": NOT_DRAFT})
    changed = {field: value for field, value in changes.items() if value != getattr(order, field)}
    _assert_references_usable(changed, tenant_id=order.tenant_id, user=user, permission=UPDATE_KEY)
    old_lines = [_entered(line) for line in order.lines.all()]
    new_lines = old_lines if lines is None else list(lines)
    campus_id = changed.get("campus_id", order.campus_id)
    moved = "campus_id" in changed
    if new_lines != old_lines or (moved and lines is not None):
        _assert_lines_usable(new_lines, campus_id=campus_id)
    elif moved:
        _assert_stock_on_campus(old_lines, campus_id=campus_id)

    audited = (*changed, "subtotal", "total_amount")
    before = {field: getattr(order, field) for field in audited}
    for field, value in changed.items():
        setattr(order, field, value)
    _set_totals(order, new_lines)
    after = {field: getattr(order, field) for field in audited}
    changed_fields = [field for field in audited if before[field] != after[field]]
    before = {field: before[field] for field in changed_fields}
    after = {field: after[field] for field in changed_fields}
    if new_lines != old_lines:
        order.lines.all().delete()
        _insert_lines(order, new_lines, actor_id=user.pk)
        before["lines"] = [line._asdict() for line in old_lines]
        after["lines"] = [line._asdict() for line in new_lines]
    if after:
        order.updated_by = user.pk
        order.save(update_fields=[*changed_fields, "updated_by", "updated_at"])
    prefetch_related_objects([order], order_lines())
    return OrderUpdate(order, before, after)


def assert_order_usable(order: PurchaseOrder, *, user: AbstractBaseUser) -> None:
    """Refuse a stored draft that could not be written again as it is."""
    stored = ("supplier_id", "campus_id", "expense_category_id")
    _assert_references_usable(
        {field: getattr(order, field) for field in stored},
        tenant_id=order.tenant_id,
        user=user,
        permission=UPDATE_KEY,
    )
    _assert_lines_usable([_entered(line) for line in order.lines.all()], campus_id=order.campus_id)


def _assert_references_usable(
    fields: Mapping[str, Any], *, tenant_id: uuid.UUID, user: AbstractBaseUser, permission: str
) -> None:
    """Refuse a supplier, campus or expense category that ``fields`` may not name."""
    if (supplier_id := fields.get("supplier_id")) is not None:
        resolve_supplier(tenant_id=tenant_id, supplier_id=supplier_id)
    if (campus_id := fields.get("campus_id")) is not None:
        assert_campus_usable(campus_id, user=user, permission=permission)
    category_id = fields.get("expense_category_id")
    if category_id is not None and not is_usable_expense_category(category_id):
        raise DomainRuleViolation({"expense_category_id": UNKNOWN_EXPENSE_CATEGORY})


def _assert_lines_usable(lines: Sequence[Line], *, campus_id: uuid.UUID) -> None:
    """Refuse every line that breaks a rule, all in one answer."""
    stock_ids = _stock_ids(lines)
    stock_items = _active_stock_on(campus_id, stock_ids)
    categories = set(
        AssetCategory.objects.alive()
        .filter(pk__in=[line.asset_category_id for line in lines if line.asset_category_id])
        .values_list("pk", flat=True)
    )
    refusals: dict[str, str] = {}
    seen: set[uuid.UUID] = set()
    for index, line in enumerate(lines):
        if line.item_type == PurchaseOrderItemType.STOCK_ITEM:
            refused = _stock_line_refusals(line, stock_items=stock_items, seen=seen)
        else:
            refused = _asset_line_refusals(line, categories=categories)
        if _line_total(line) > MONEY_MAX:
            refused["line_total"] = LINE_TOO_LARGE
        refusals |= {f"lines.{index}.{field}": issue for field, issue in refused.items()}
    if refusals:
        raise DomainRuleViolation(refusals)


def _stock_line_refusals(
    line: Line, *, stock_items: Collection[uuid.UUID], seen: set[uuid.UUID]
) -> dict[str, str]:
    """What is wrong with the line; ``seen`` collects the items of the lines before it."""
    refused = {}
    if line.stock_item_id is None or line.stock_item_id not in stock_items:
        refused["stock_item_id"] = UNKNOWN_ITEM
    elif line.stock_item_id in seen:
        refused["stock_item_id"] = LISTED_TWICE
    else:
        seen.add(line.stock_item_id)
    if line.asset_category_id is not None:
        refused["asset_category_id"] = CATEGORY_ON_STOCK_LINE
    if line.description:
        refused["description"] = DESCRIPTION_ON_STOCK_LINE
    return refused


def _asset_line_refusals(line: Line, *, categories: Collection[uuid.UUID]) -> dict[str, str]:
    refused = {}
    if line.asset_category_id is None or line.asset_category_id not in categories:
        refused["asset_category_id"] = UNKNOWN_CATEGORY
    if not line.description.strip():
        refused["description"] = NO_DESCRIPTION
    if line.stock_item_id is not None:
        refused["stock_item_id"] = STOCK_ITEM_ON_ASSET_LINE
    if line.quantity % 1 != 0 or line.quantity > MAX_ASSET_LINE_QUANTITY:
        refused["quantity"] = ASSET_QUANTITY
    return refused


def _assert_stock_on_campus(lines: Sequence[Line], *, campus_id: uuid.UUID) -> None:
    """Refuse a campus change when a kept stock line names no active item there."""
    stock_ids = _stock_ids(lines)
    if stock_ids - _active_stock_on(campus_id, stock_ids):
        raise DomainRuleViolation({"campus_id": ITEMS_NOT_ON_CAMPUS})


def _stock_ids(lines: Iterable[Line]) -> set[uuid.UUID]:
    return {line.stock_item_id for line in lines if line.stock_item_id is not None}


def _active_stock_on(campus_id: uuid.UUID, stock_ids: Collection[uuid.UUID]) -> set[uuid.UUID]:
    return set(
        StockItem.objects.alive()
        .filter(campus_id=campus_id, status=StockItemStatus.ACTIVE, pk__in=stock_ids)
        .values_list("pk", flat=True)
    )


def _line_total(line: Line) -> Decimal:
    return quantize_money(line.quantity * line.unit_price)


def _set_totals(order: PurchaseOrder, lines: Iterable[Line]) -> None:
    subtotal = sum((_line_total(line) for line in lines), ZERO)
    total = subtotal + order.tax_amount
    if total > MONEY_MAX:
        raise DomainRuleViolation({"total_amount": TOTAL_TOO_LARGE})
    order.subtotal, order.total_amount = subtotal, total


def _entered(line: PurchaseOrderItem) -> Line:
    return Line(**{field: getattr(line, field) for field in Line._fields})


def _insert_lines(order: PurchaseOrder, lines: Iterable[Line], *, actor_id: uuid.UUID) -> None:
    PurchaseOrderItem.objects.bulk_create(
        PurchaseOrderItem(
            tenant_id=order.tenant_id,
            purchase_order=order,
            line_no=line_no,
            line_total=_line_total(line),
            created_by=actor_id,
            updated_by=actor_id,
            **line._asdict(),
        )
        for line_no, line in enumerate(lines, start=1)
    )
