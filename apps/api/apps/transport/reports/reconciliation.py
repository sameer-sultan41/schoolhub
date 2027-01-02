"""What each month of the billing reconciliation needs from the school (transport.md §13)."""

from __future__ import annotations

from django.db import models

from apps.transport.charges import MonthBalance
from core.money import ZERO


class ReconciliationState(models.TextChoices):
    BILLED = "billed", "Billed"
    NOT_YET_INVOICED = "not_yet_invoiced", "Not yet invoiced"
    NEEDS_BILL_NOW = "needs_bill_now", "Needs Bill now"
    NO_FEE_STRUCTURE = "no_fee_structure", "No fee structure"
    NO_FEE_SET = "no_fee_set", "No fee set"
    WAIVED = "waived", "Waived"
    OVER_BILLED = "over_billed", "Over-billed"


def state_of(balance: MonthBalance, *, can_bill: bool) -> ReconciliationState | None:
    """The first thing to act on; None for a free month, where there is nothing to bill."""
    # First: the amounts leave that ride out, so nobody should bill or refund by them yet.
    if balance.no_price:
        return ReconciliationState.NO_FEE_SET
    if balance.over_billed > ZERO:
        return ReconciliationState.OVER_BILLED
    if balance.unbilled > ZERO:
        if not can_bill:
            return ReconciliationState.NO_FEE_SET
        if balance.needs_bill_now:
            return ReconciliationState.NEEDS_BILL_NOW
        if balance.no_fee_structure:
            return ReconciliationState.NO_FEE_STRUCTURE
        return ReconciliationState.NOT_YET_INVOICED
    if balance.passed_over:
        return ReconciliationState.NO_FEE_SET
    if balance.waived > ZERO:
        return ReconciliationState.WAIVED
    return ReconciliationState.BILLED if balance.invoiced > ZERO else None
