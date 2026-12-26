"""What an order received against what its supplier billed (docs/03-modules §20)."""

from __future__ import annotations

from decimal import Decimal
from typing import Any, NamedTuple

from django.db.models import F, OuterRef, QuerySet, Sum
from django.db.models.functions import Coalesce, Greatest, Round

from apps.inventory_assets.expressions import decimal_output, per_row, zero
from apps.inventory_assets.models import PurchaseInvoice, PurchaseOrder, PurchaseOrderItem
from core.money import ZERO

# Rounded per line as `line_total` is, so a full receipt is worth the order's subtotal.
RECEIVED_LINE_VALUE = Round(F("received_quantity") * F("unit_price"), 2)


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


def with_billing(orders: QuerySet[Any]) -> QuerySet[Any]:
    """Each order with its received, billed and received-not-billed value, all but the tax net."""
    lines = PurchaseOrderItem.objects.filter(purchase_order=OuterRef("pk"))
    invoices = PurchaseInvoice.objects.alive().filter(purchase_order=OuterRef("pk"))
    return orders.annotate(
        received_value=_order_total(lines, RECEIVED_LINE_VALUE),
        billed_value=_order_total(invoices, F("amount")),
        billed_tax=_order_total(invoices, F("tax_amount")),
    ).annotate(
        received_not_billed=Greatest(
            F("received_value") - F("billed_value"), zero(), output_field=decimal_output()
        )
    )


def match_order(order: PurchaseOrder) -> OrderMatch:
    """Ordered, received and billed, all net of tax. An invoice bills the order, not a line."""
    lines = order.lines.select_related("stock_item", "asset_category").annotate(
        value_received=RECEIVED_LINE_VALUE
    )
    billing = with_billing(PurchaseOrder.objects.filter(pk=order.pk)).get()
    return OrderMatch(
        lines=[
            MatchedLine(line, line.quantity - line.received_quantity, line.value_received)
            for line in lines
        ],
        ordered=order.subtotal,
        received=billing.received_value,
        billed=billing.billed_value,
        billed_tax=billing.billed_tax,
        received_not_billed=billing.received_not_billed,
    )


def received_value(order: PurchaseOrder) -> Decimal:
    """The value of what ``order`` received, at its own prices and net of tax."""
    total: Decimal = order.lines.aggregate(net=Sum(RECEIVED_LINE_VALUE, default=ZERO))["net"]
    return total


def _order_total(rows: QuerySet[Any], amount: Any) -> Coalesce:
    total = per_row(rows, "purchase_order", Sum(amount))
    return Coalesce(total, zero(), output_field=decimal_output())
