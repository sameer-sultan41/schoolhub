"""When a school's currency may still change (ADR-0062).

Every amount is stored as a bare number in `Tenant.currency`, so changing the currency relabels
all of them at once, the append-only ledger included. It is therefore fixed as soon as the school
holds one recorded amount. Prices that are only configuration (fee schedules, discounts, budgets,
route fares, an application fee) do not fix it: nothing has been charged from them yet.

`tests/test_currency.py` fails when a new money column is not classified here or there.
"""

from __future__ import annotations

from django.db.models import Model, Q

from apps.fees_finance.models import (
    Expense,
    FeeInvoice,
    Fine,
    GatewayReconciliationIssue,
    LedgerEntry,
    Payment,
    SettlementRow,
    StudentCharge,
)
from apps.inventory_assets.models import (
    Asset,
    AssetMaintenance,
    PurchaseInvoice,
    PurchaseOrder,
    StockItem,
    StockMovement,
)
from apps.library.models import BookCopy, LibraryFine
from apps.transport.models import VehicleMaintenance
from core.api.exceptions import DomainRuleViolation
from core.tenancy.models import TenantOwnedModel

# Each model holding recorded amounts, and which of its live rows carry one. Commonest first:
# the check stops at the first match.
RECORDED_MONEY: tuple[tuple[type[Model], Q], ...] = (
    (LedgerEntry, Q()),
    (FeeInvoice, Q()),
    (Payment, Q()),
    (Fine, Q()),
    (StudentCharge, Q()),
    (Expense, Q()),
    (SettlementRow, Q()),
    (GatewayReconciliationIssue, Q()),
    (LibraryFine, Q()),
    (BookCopy, Q(purchase_price__isnull=False)),
    (PurchaseOrder, Q()),
    (PurchaseInvoice, Q()),
    (StockItem, Q(unit_cost__isnull=False)),
    (StockMovement, Q(unit_cost__isnull=False)),
    (Asset, Q(purchase_cost__isnull=False)),
    (AssetMaintenance, Q(cost__isnull=False)),
    (VehicleMaintenance, Q(cost__isnull=False)),
)


def assert_currency_can_change(*, current: str, new: str) -> None:
    """422 on ``currency`` when the bound school already holds recorded amounts.

    Run inside the school's `tenant_context`, with its tenant row locked, so two writers cannot
    both pass. An amount in a transaction that has not committed yet is not seen, so it does not
    block the change.
    """
    if new == current:
        return
    for model, holds_amount in RECORDED_MONEY:
        rows = model._default_manager.filter(holds_amount)
        # An append-only table has no `deleted_at`: every row of it counts.
        if issubclass(model, TenantOwnedModel):
            rows = rows.filter(deleted_at__isnull=True)
        if rows.exists():
            raise DomainRuleViolation(
                {
                    "currency": f"The currency is fixed at {current}: this school already has "
                    "recorded amounts."
                }
            )
