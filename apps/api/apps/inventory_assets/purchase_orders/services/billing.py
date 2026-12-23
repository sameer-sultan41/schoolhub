"""What an order received against what its supplier billed (docs/03-modules §20)."""

from __future__ import annotations

from collections.abc import Iterable
from decimal import Decimal
from typing import NamedTuple

from django.db.models import Sum

from apps.inventory_assets.models import PurchaseInvoice, PurchaseOrder, PurchaseOrderItem
from core.money import ZERO, quantize_money


class MatchedLine(NamedTuple):
    line: PurchaseOrderItem
    remaining_quantity: Decimal
    received_value: Decimal


class OrderMatch(NamedTuple):
    lines: list[MatchedLine]
    ordered: Decimal
    received: Decimal
    billed: Decimal
    billed_tax: Decimal
    received_not_billed: Decimal


def match_order(order: PurchaseOrder) -> OrderMatch:
    """Ordered, received and billed, all net of tax. An invoice bills the order, not a line."""
    lines = [
        MatchedLine(line, line.quantity - line.received_quantity, _line_value(line))
        for line in order.lines.all()
    ]
    received = received_value(order.lines.all())
    billed = (
        PurchaseInvoice.objects.alive()
        .filter(purchase_order=order)
        .aggregate(net=Sum("amount", default=ZERO), tax=Sum("tax_amount", default=ZERO))
    )
    return OrderMatch(
        lines=lines,
        ordered=order.subtotal,
        received=received,
        billed=billed["net"],
        billed_tax=billed["tax"],
        received_not_billed=max(received - billed["net"], ZERO),
    )


def received_value(lines: Iterable[PurchaseOrderItem]) -> Decimal:
    """The value of what was received, at the order's prices and net of tax."""
    return sum((_line_value(line) for line in lines), ZERO)


def _line_value(line: PurchaseOrderItem) -> Decimal:
    # Rounded per line as `line_total` is, so a full receipt is worth the order's subtotal.
    return quantize_money(line.received_quantity * line.unit_price)
