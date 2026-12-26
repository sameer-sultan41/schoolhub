"""Purchase orders by supplier and status, and what they spent by expense category."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

from django.db.models import (
    Avg,
    Case,
    Count,
    DateField,
    DurationField,
    ExpressionWrapper,
    F,
    OuterRef,
    QuerySet,
    Subquery,
    Sum,
    Value,
    When,
)

from apps.inventory_assets.models import (
    ORDERED_STATUSES,
    RECEIVABLE_STATUSES,
    PurchaseInvoice,
    PurchaseOrder,
    PurchaseReceipt,
)
from apps.inventory_assets.purchase_orders.services.billing import with_billing
from apps.inventory_assets.reports.filters import InventoryReportFilters
from apps.inventory_assets.reports.measures import elapsed_days
from core.money import ZERO
from core.rbac.permissions import AnyOf, RbacUser, scope_queryset


def build(
    *,
    filters: InventoryReportFilters,
    user: RbacUser,
    permission: str | AnyOf,
    limit: int | None = None,
) -> list[dict[str, Any]]:
    orders = _orders(filters=filters, user=user, permission=permission)
    receipts = PurchaseReceipt.objects.filter(purchase_order=OuterRef("pk"))
    first_received_on = Subquery(
        receipts.order_by("received_on").values("received_on")[:1], output_field=DateField()
    )
    groups = (
        with_billing(orders)
        .annotate(
            outstanding=Case(
                When(status__in=RECEIVABLE_STATUSES, then=F("subtotal") - F("received_value")),
                default=Value(ZERO),
            ),
            lead_time=ExpressionWrapper(
                first_received_on - F("order_date"), output_field=DurationField()
            ),
        )
        .values("supplier_id", "supplier__name", "status")
        .annotate(
            order_count=Count("pk"),
            ordered_total=Sum("subtotal"),
            received_total=Sum("received_value"),
            outstanding_total=Sum("outstanding"),
            not_billed_total=Sum("received_not_billed"),
            # An order without a receipt has no lead time, and Avg leaves a null out.
            average_lead_time=Avg("lead_time"),
        )
        .order_by("supplier__name", "supplier_id", "status")[:limit]
    )
    return [
        {
            "supplier_id": group["supplier_id"],
            "supplier": group["supplier__name"],
            "status": group["status"],
            "order_count": group["order_count"],
            "ordered_value": group["ordered_total"],
            "received_value": group["received_total"],
            "outstanding_value": group["outstanding_total"],
            "received_not_billed": group["not_billed_total"],
            "average_lead_days": None
            if group["average_lead_time"] is None
            else elapsed_days(group["average_lead_time"]),
        }
        for group in groups
    ]


def build_spend(
    *,
    filters: InventoryReportFilters,
    user: RbacUser,
    permission: str | AnyOf,
    limit: int | None = None,
) -> list[dict[str, Any]]:
    """What orders sent to a supplier spent.

    Ordered and received go by the order's category, billed by the invoice's own.
    """
    orders = _orders(filters=filters, user=user, permission=permission).filter(
        status__in=ORDERED_STATUSES
    )
    category = ("expense_category_id", "expense_category__name")
    ordered = (
        with_billing(orders)
        .values(*category)
        .annotate(ordered_total=Sum("subtotal"), received_total=Sum("received_value"))
        .order_by()
    )
    billed = (
        PurchaseInvoice.objects.alive()
        .filter(purchase_order__in=orders.order_by().values("pk"))
        .values(*category)
        .annotate(billed_total=Sum("amount"))
        .order_by()
    )
    names: dict[uuid.UUID | None, str] = {}
    totals: dict[uuid.UUID | None, dict[str, Decimal]] = {}
    groups: list[Any] = [*ordered, *billed]
    for group in groups:
        category_id = group["expense_category_id"]
        names[category_id] = group["expense_category__name"] or ""
        total = totals.setdefault(category_id, {})
        for column in ("ordered_total", "received_total", "billed_total"):
            if column in group:
                total[column] = group[column]
    # By name, the group without a category last.
    listed = sorted(names, key=lambda key: (key is None, names[key], str(key)))
    return [
        {
            "expense_category_id": category_id,
            "expense_category": names[category_id],
            "ordered_value": totals[category_id].get("ordered_total", ZERO),
            "received_value": totals[category_id].get("received_total", ZERO),
            "billed_value": totals[category_id].get("billed_total", ZERO),
        }
        for category_id in listed[:limit]
    ]


def _orders(
    *, filters: InventoryReportFilters, user: RbacUser, permission: str | AnyOf
) -> QuerySet[PurchaseOrder]:
    """The orders created in the period that the user's key reaches."""
    orders: QuerySet[PurchaseOrder] = scope_queryset(
        PurchaseOrder.objects.alive(), user, permission=permission
    ).filter(filters.on_campus("campus_id"), filters.in_period("created_at"))
    return orders
