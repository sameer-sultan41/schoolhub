"""The cost of maintenance as a finance expense (ADR-0046)."""

from __future__ import annotations

import uuid
from collections.abc import Iterable

from apps.fees_finance.services import FinanceDisabled, record_module_expense
from apps.inventory_assets.expenses import (
    SOURCE_MODULE,
    assert_no_live_expense,
    finance_enabled,
    refusals_as,
    resolve_expense_category,
)
from apps.inventory_assets.models import AssetMaintenance
from core.api.exceptions import DomainRuleViolation
from core.money import ZERO

# What an expense is made of; none of it changes while finance holds a live one.
SENT_FIELDS = frozenset(
    {"cost", "tax_amount", "expense_category_id", "payment_method", "supplier_id", "performed_on"}
)

# Finance's field names in a refusal, as this API's.
_OUR_FIELDS = {
    "amount": "cost",
    "source_reference": "cost",
    "expense_category": "expense_category_id",
    "vendor_name": "supplier_id",
    "campus": "asset_id",
}


def assert_not_with_finance(record: AssetMaintenance, changed: Iterable[str]) -> None:
    """Refuse a change to what finance was sent, until it rejects or reverses the expense."""
    assert_no_live_expense(
        tenant_id=record.tenant_id, source_id=record.pk, fields=SENT_FIELDS.intersection(changed)
    )


def record_cost(record: AssetMaintenance, *, actor_id: uuid.UUID) -> None:
    """Set ``record.expense`` to the live expense for its cost; the caller saves the record."""
    if not finance_enabled(record.tenant_id):
        raise FinanceDisabled()
    category_id = resolve_expense_category(record.expense_category_id)
    if record.cost is None or record.performed_on is None:
        raise DomainRuleViolation({"cost": "Only completed work with a cost has an expense."})
    asset = record.asset
    summary = f"{record.get_maintenance_type_display()}: {asset.asset_tag} {asset.name}"
    with refusals_as(_OUR_FIELDS):
        expense = record_module_expense(
            tenant_id=record.tenant_id,
            source_module=SOURCE_MODULE,
            source_reference=record.pk,
            expense_category_id=category_id,
            campus_id=asset.campus_id,
            vendor_name=record.supplier.name if record.supplier else None,
            description=f"{summary}. {record.description}" if record.description else summary,
            amount=record.cost,
            tax_amount=ZERO if record.tax_amount is None else record.tax_amount,
            expense_date=record.performed_on,
            payment_method=record.payment_method,
            receipt_file=None,
            actor_id=actor_id,
        )
    # Kept, so a later change of the default does not make a repeat call differ.
    record.expense_category_id = category_id
    record.expense = expense
