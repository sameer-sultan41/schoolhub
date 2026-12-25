"""Supplier invoices and the finance expense each one becomes (docs/03-modules §20)."""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from contextlib import AbstractContextManager
from decimal import Decimal
from typing import Any, NamedTuple

from django.contrib.auth.base_user import AbstractBaseUser
from django.db import transaction
from django.db.models import QuerySet, Sum
from django.shortcuts import get_object_or_404

from apps.fees_finance.services import FinanceDisabled, expense_problems, record_module_expense
from apps.inventory_assets.constraints import refuse_duplicate
from apps.inventory_assets.dates import assert_not_future
from apps.inventory_assets.expenses import (
    SOURCE_MODULE,
    assert_no_live_expense,
    finance_enabled,
    refusals_as,
    resolve_expense_category,
)
from apps.inventory_assets.models import BILLABLE_STATUSES, PurchaseInvoice, PurchaseOrder
from apps.inventory_assets.purchase_orders.services.billing import received_value
from apps.inventory_assets.purchase_orders.services.drafts import (
    UPDATE_KEY,
    VIEW_KEY,
    lock_order,
)
from apps.inventory_assets.settings.services import (
    UNKNOWN_EXPENSE_CATEGORY,
    is_usable_expense_category,
)
from apps.inventory_assets.uploads import PURCHASE_INVOICE
from core.api.exceptions import DomainRuleViolation
from core.files.models import File
from core.files.services import assert_file_usable
from core.money import ZERO, quantize_money
from core.rbac.permissions import scope_queryset

UNKNOWN_ORDER = "Choose an existing purchase order."
NOTHING_RECEIVED = "Only an order with a receipt can be billed."
ORDER_FIXED = "The order of an invoice cannot be changed."
UNKNOWN_FILE = "Choose an uploaded invoice file."
NUMBER_TAKEN = "An invoice with this number is already recorded for this supplier."
NOTE_NEEDED = (
    "The order's invoices exceed the value of the received goods. Say why, also when the "
    "reason is the one given before."
)

# What an expense is made of; none of it changes while finance holds a live one.
SENT_FIELDS = frozenset(
    {
        "invoice_no",
        "invoice_date",
        "amount",
        "tax_amount",
        "payment_method",
        "expense_category_id",
        "file_id",
        "variance_note",
    }
)

# Finance's field names in a refusal, as this API's.
_OUR_FIELDS = {
    "source_reference": "amount",
    "expense_category": "expense_category_id",
    "receipt_file": "file_id",
    "vendor_name": "purchase_order_id",
    "campus": "purchase_order_id",
}


class InvoiceUpdate(NamedTuple):
    """An invoice and its audited fields that changed; both empty when nothing did."""

    invoice: PurchaseInvoice
    before: dict[str, Any]
    after: dict[str, Any]


@transaction.atomic
def create_invoice(
    fields: Mapping[str, Any], *, tenant_id: uuid.UUID, user: AbstractBaseUser
) -> PurchaseInvoice:
    """Save a bill for received goods and, when the school uses finance, its expense."""
    order = _lock_billable_order(fields["purchase_order_id"], user=user)
    invoice = PurchaseInvoice(
        tenant_id=tenant_id,
        supplier=order.supplier,
        created_by=user.pk,
        updated_by=user.pk,
        **fields,
    )
    invoice.purchase_order = order
    _assert_usable(fields, tenant_id=tenant_id, user=user)
    _assert_variance_noted(invoice, note=invoice.variance_note)
    with _refuse_same_number():
        invoice.save(force_insert=True)
    # After the insert, so an invoice finance refuses takes no expense number.
    if finance_enabled(tenant_id):
        _record_expense(invoice, actor_id=user.pk)
        invoice.save(update_fields=["expense", "expense_category", "updated_at"])
    return invoice


@transaction.atomic
def update_invoice(
    invoices: QuerySet[PurchaseInvoice],
    invoice_id: uuid.UUID,
    *,
    changes: Mapping[str, Any],
    user: AbstractBaseUser,
) -> InvoiceUpdate:
    """Correct an invoice found in ``invoices``; only a value that differs is checked."""
    invoice = _lock_invoice(invoices, invoice_id)
    before = {field: getattr(invoice, field) for field in changes}
    after = {field: value for field, value in changes.items() if value != before[field]}
    if not after:
        return InvoiceUpdate(invoice, {}, {})
    if "purchase_order_id" in after:
        raise DomainRuleViolation({"purchase_order_id": ORDER_FIXED})
    assert_no_live_expense(
        tenant_id=invoice.tenant_id,
        source_id=invoice.pk,
        fields=SENT_FIELDS.intersection(after),
    )
    _assert_usable(after, tenant_id=invoice.tenant_id, user=user)
    for field, value in after.items():
        setattr(invoice, field, value)
    if not after.keys().isdisjoint({"amount", "variance_note"}):
        # The stored note explained a smaller amount, so a raise has to send one, even the same.
        is_raised = "amount" in after and after["amount"] > before["amount"]
        note = changes.get("variance_note", "") if is_raised else invoice.variance_note
        _assert_variance_noted(invoice, note=note)
    invoice.updated_by = user.pk
    with _refuse_same_number():
        invoice.save(update_fields=[*after, "updated_by", "updated_at"])
    return InvoiceUpdate(invoice, {field: before[field] for field in after}, after)


@transaction.atomic
def post_expense(
    invoices: QuerySet[PurchaseInvoice], invoice_id: uuid.UUID, *, user: AbstractBaseUser
) -> InvoiceUpdate:
    """Record the expense of an invoice that has no live one; a repeat changes nothing."""
    invoice = _lock_invoice(invoices, invoice_id)
    audited = ("expense_id", "expense_category_id")
    before = {field: getattr(invoice, field) for field in audited}
    _record_expense(invoice, actor_id=user.pk)
    if invoice.expense_id == before["expense_id"]:
        return InvoiceUpdate(invoice, {}, {})
    invoice.updated_by = user.pk
    invoice.save(update_fields=["expense", "expense_category", "updated_by", "updated_at"])
    return InvoiceUpdate(invoice, before, {field: getattr(invoice, field) for field in audited})


def _lock_billable_order(order_id: uuid.UUID, *, user: AbstractBaseUser) -> PurchaseOrder:
    """The order, locked; one the caller may not edit answers like an unknown one."""
    orders = PurchaseOrder.objects.alive().select_related("supplier", "campus")
    for key in (VIEW_KEY, UPDATE_KEY):
        orders = scope_queryset(orders, user, permission=key)
    order = orders.select_for_update(of=("self",), no_key=True).filter(pk=order_id).first()
    if order is None:
        raise DomainRuleViolation({"purchase_order_id": UNKNOWN_ORDER})
    if order.status not in BILLABLE_STATUSES:
        raise DomainRuleViolation({"purchase_order_id": NOTHING_RECEIVED})
    return order


def _lock_invoice(invoices: QuerySet[PurchaseInvoice], invoice_id: uuid.UUID) -> PurchaseInvoice:
    """The invoice, locked after its order; 404 once it is not in ``invoices``."""
    order_id = get_object_or_404(invoices, pk=invoice_id).purchase_order_id
    lock_order(PurchaseOrder.objects.all(), order_id)
    return get_object_or_404(invoices.select_for_update(of=("self",), no_key=True), pk=invoice_id)


def _refuse_same_number() -> AbstractContextManager[None]:
    return refuse_duplicate("purchase_invoices_no_unique", field="invoice_no", message=NUMBER_TAKEN)


def _assert_usable(
    changes: Mapping[str, Any], *, tenant_id: uuid.UUID, user: AbstractBaseUser
) -> None:
    """Refuse a date, category, payment method or file the invoice may not have."""
    if (invoice_date := changes.get("invoice_date")) is not None:
        assert_not_future(invoice_date, tenant_id=tenant_id, field="invoice_date")
    category_id = changes.get("expense_category_id")
    if category_id is not None and not is_usable_expense_category(category_id):
        raise DomainRuleViolation({"expense_category_id": UNKNOWN_EXPENSE_CATEGORY})
    if problems := expense_problems(payment_method=changes.get("payment_method")):
        raise DomainRuleViolation(problems)
    if (file_id := changes.get("file_id")) is not None:
        file = File.objects.alive().filter(pk=file_id).first()
        if file is None:
            raise DomainRuleViolation({"file_id": UNKNOWN_FILE})
        # Their own upload only: the file may be another campus's invoice otherwise.
        assert_file_usable(
            file=file, purpose=PURCHASE_INVOICE.key, uploaded_by=user.pk, field="file_id"
        )


def _assert_variance_noted(invoice: PurchaseInvoice, *, note: str) -> None:
    """Billing more than was received needs a note; the order is locked, so no other bill races."""
    if not note and _excess(invoice) > ZERO:
        raise DomainRuleViolation({"variance_note": NOTE_NEEDED})


def _excess(invoice: PurchaseInvoice) -> Decimal:
    """What the order's invoices, with ``invoice`` as it is now, bill above the received goods."""
    others: Decimal = (
        PurchaseInvoice.objects.alive()
        .filter(purchase_order_id=invoice.purchase_order_id)
        .exclude(pk=invoice.pk)
        .aggregate(net=Sum("amount", default=ZERO))["net"]
    )
    return others + invoice.amount - received_value(invoice.purchase_order.lines.all())


def _expense_description(invoice: PurchaseInvoice) -> str:
    """Names the bill and any excess: whoever approves the payment may not open the invoice."""
    order_no = invoice.purchase_order.po_no
    excess = _excess(invoice)
    if excess <= ZERO:
        return f"Invoice {invoice.invoice_no} for purchase order {order_no}"
    # The note may be on another invoice of the order, one recorded after this.
    reason = invoice.variance_note or "no reason given on this invoice"
    # The excess comes first, because finance's list cuts a long description.
    return (
        f"Billed {quantize_money(excess)} above the goods received on {order_no}: {reason}. "
        f"Invoice {invoice.invoice_no}"
    )


def _record_expense(invoice: PurchaseInvoice, *, actor_id: uuid.UUID) -> None:
    """Set ``invoice.expense`` to the live expense for the bill; the caller saves the invoice."""
    if not finance_enabled(invoice.tenant_id):
        raise FinanceDisabled()
    order = invoice.purchase_order
    category_id = resolve_expense_category(invoice.expense_category_id, order.expense_category_id)
    with refusals_as(_OUR_FIELDS):
        expense = record_module_expense(
            tenant_id=invoice.tenant_id,
            source_module=SOURCE_MODULE,
            source_reference=invoice.pk,
            expense_category_id=category_id,
            campus_id=order.campus_id,
            vendor_name=invoice.supplier.name,
            description=_expense_description(invoice),
            amount=invoice.amount,
            tax_amount=invoice.tax_amount,
            expense_date=invoice.invoice_date,
            payment_method=invoice.payment_method,
            receipt_file=invoice.file,
            actor_id=actor_id,
        )
    # Kept, so a later change of the default does not make a repeat call differ.
    invoice.expense_category_id = category_id
    invoice.expense = expense
