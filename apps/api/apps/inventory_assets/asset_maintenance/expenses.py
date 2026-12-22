"""The cost of maintenance as a finance expense (ADR-0046)."""

from __future__ import annotations

import uuid
from collections.abc import Iterable

from apps.fees_finance.services import (
    FinanceDisabled,
    live_module_expense,
    record_module_expense,
)
from apps.inventory_assets.models import AssetMaintenance
from apps.inventory_assets.settings.services import inventory_settings
from core.api.exceptions import DomainRuleViolation
from core.money import ZERO
from core.tenancy.features import is_feature_enabled

# Names this module on every expense it records.
SOURCE_MODULE = "inventory_assets"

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


def finance_enabled(tenant_id: uuid.UUID) -> bool:
    return is_feature_enabled("module.fees_finance", tenant_id=tenant_id)


def assert_not_with_finance(record: AssetMaintenance, changed: Iterable[str]) -> None:
    """Refuse a change to what finance was sent, until it rejects or reverses the expense."""
    sent = SENT_FIELDS.intersection(changed)
    if not sent:
        return
    expense = live_module_expense(
        tenant_id=record.tenant_id, source_module=SOURCE_MODULE, source_reference=record.pk
    )
    if expense is not None:
        message = (
            f"{expense.expense_no} is already recorded with this. "
            "Finance has to reject or reverse it first."
        )
        raise DomainRuleViolation(dict.fromkeys(sorted(sent), message))


def record_cost(record: AssetMaintenance, *, actor_id: uuid.UUID) -> None:
    """Set ``record.expense`` to the live expense for its cost; the caller saves the record."""
    if not finance_enabled(record.tenant_id):
        raise FinanceDisabled()
    category_id = record.expense_category_id or inventory_settings().default_expense_category_id
    if category_id is None:
        raise DomainRuleViolation(
            {
                "expense_category_id": (
                    "Choose an expense category, or set a default one in the inventory settings."
                )
            }
        )
    if record.cost is None or record.performed_on is None:
        raise DomainRuleViolation({"cost": "Only completed work with a cost has an expense."})
    asset = record.asset
    summary = f"{record.get_maintenance_type_display()}: {asset.asset_tag} {asset.name}"
    try:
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
    except DomainRuleViolation as exc:
        if not isinstance(exc.detail, dict):
            raise
        raise DomainRuleViolation(
            {_OUR_FIELDS.get(field, field): issue for field, issue in exc.detail.items()}
        ) from exc
    # Kept, so a later change of the default does not make a repeat call differ.
    record.expense_category_id = category_id
    record.expense = expense
