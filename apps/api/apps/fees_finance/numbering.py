"""Gapless document numbers for invoices and receipts.

Every number here goes through `core.tenancy.sequences.allocate_number`, whose
own module docstring already names this module as a future caller: a counter row
taken `FOR UPDATE` in the same transaction as the document it numbers. It
refuses to run outside a transaction, and that assertion *is* the gapless
guarantee — a rolled-back allocation was never issued, so nothing is skipped.

The pattern mechanics are `core.tenancy.number_patterns`' (ADR-0047).

Patterns live in `TenantSettings.finance`, a namespace this module introduces
beside the existing `academic` and `hr` ones — the same reasoning `hr` records:
a module's configuration gets its own key rather than crowding another's.
"""

from __future__ import annotations

import datetime
import uuid

from core.tenancy import number_patterns

DEFAULT_INVOICE_PATTERN = "INV-{year}-{seq:05d}"
DEFAULT_RECEIPT_PATTERN = "RCP-{year}-{seq:05d}"
DEFAULT_EXPENSE_PATTERN = "EXP-{year}-{seq:05d}"

_TOKENS = ("year",)


def _pattern(*, tenant_id: uuid.UUID, key: str, default: str, field: str) -> str:
    from core.tenancy.models import TenantSettings

    settings = TenantSettings.objects.filter(tenant_id=tenant_id).first()
    finance = (settings.finance if settings else None) or {}
    pattern = (finance.get(key) or default).strip() or default
    # Checked on read, so a bad setting is named before a billing run rather than by a unique index.
    number_patterns.assert_pattern_is_valid(
        pattern, field=field, tokens=_TOKENS, require_seq=True, strict=False
    )
    return pattern


def _allocate(*, tenant_id: uuid.UUID, scope: str, pattern: str, on_date: datetime.date) -> str:
    return number_patterns.allocate(
        tenant_id=tenant_id, scope=scope, pattern=pattern, values={"year": str(on_date.year)}
    )


def allocate_invoice_no(*, tenant_id: uuid.UUID, issue_date: datetime.date) -> str:
    return _allocate(
        tenant_id=tenant_id,
        scope="invoice_number",
        pattern=_pattern(
            tenant_id=tenant_id,
            key="invoice_number_pattern",
            default=DEFAULT_INVOICE_PATTERN,
            field="invoice_number_pattern",
        ),
        on_date=issue_date,
    )


def allocate_expense_no(*, tenant_id: uuid.UUID, on_date: datetime.date) -> str:
    """Used by PR D. An expense register with holes in it is the second thing an
    auditor asks about, after the receipt book."""
    return _allocate(
        tenant_id=tenant_id,
        scope="expense_number",
        pattern=_pattern(
            tenant_id=tenant_id,
            key="expense_number_pattern",
            default=DEFAULT_EXPENSE_PATTERN,
            field="expense_number_pattern",
        ),
        on_date=on_date,
    )


def allocate_receipt_no(*, tenant_id: uuid.UUID, issued_on: datetime.date) -> str:
    """Used by PR C. Defined here so both numbers share one implementation."""
    return _allocate(
        tenant_id=tenant_id,
        scope="receipt_number",
        pattern=_pattern(
            tenant_id=tenant_id,
            key="receipt_number_pattern",
            default=DEFAULT_RECEIPT_PATTERN,
            field="receipt_number_pattern",
        ),
        on_date=issued_on,
    )
