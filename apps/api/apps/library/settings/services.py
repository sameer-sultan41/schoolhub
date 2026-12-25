"""The library policy: `tenant_settings.library` (library.md §5.8).

Every limit the module applies is read from here with a named default (ADR-0014). Stored values
are read defensively: a malformed key falls back to its own default.
"""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from dataclasses import asdict, dataclass
from decimal import Decimal, InvalidOperation
from typing import Any

from rest_framework import serializers

from apps.fees_finance.services import fine_fee_heads
from apps.library.numbering import is_valid_pattern
from apps.school_organization.services import lock_settings_row
from core.tenancy.models import TenantSettings

DEFAULT_STUDENT_MAX_BOOKS = 3
DEFAULT_STAFF_MAX_BOOKS = 5
DEFAULT_STUDENT_LOAN_DAYS = 14
DEFAULT_STAFF_LOAN_DAYS = 30
DEFAULT_MAX_RENEWALS = 2
# Zero: turning the module on must not start charging families.
DEFAULT_OVERDUE_RATE_PER_DAY = Decimal("0")
DEFAULT_GRACE_DAYS = 0
DEFAULT_REMINDER_DAYS_BEFORE = (2, 0)
DEFAULT_ACCESSION_PATTERN = "ACC-{seq:06d}"
DEFAULT_MEMBER_NO_PATTERN = "LIB-{seq:05d}"

# Inclusive bounds, applied to writes and to stored values alike.
INT_BOUNDS: dict[str, tuple[int, int]] = {
    "student_max_books": (1, 100),
    "staff_max_books": (1, 100),
    "student_loan_days": (1, 366),
    "staff_loan_days": (1, 366),
    "max_renewals": (0, 50),
    "grace_days": (0, 90),
}
REMINDER_DAY_BOUNDS = (0, 30)
MAX_REMINDERS = 5

# Finance's money columns are numeric(12, 2).
MONEY_DIGITS = 12
MONEY_PLACES = 2
MAX_MONEY = Decimal("9999999999.99")
# A cap or threshold of zero would forgive every fine or block every member; null means "none".
MIN_LIMIT = Decimal("0.01")

FINE_HEAD_REFUSED = "Choose an active fee head in the fine category."


@dataclass(frozen=True)
class LibrarySettings:
    student_max_books: int = DEFAULT_STUDENT_MAX_BOOKS
    staff_max_books: int = DEFAULT_STAFF_MAX_BOOKS
    student_loan_days: int = DEFAULT_STUDENT_LOAN_DAYS
    staff_loan_days: int = DEFAULT_STAFF_LOAN_DAYS
    max_renewals: int = DEFAULT_MAX_RENEWALS
    # Students only: staff loans are never fined.
    overdue_rate_per_day: Decimal = DEFAULT_OVERDUE_RATE_PER_DAY
    grace_days: int = DEFAULT_GRACE_DAYS
    overdue_fine_cap: Decimal | None = None
    blocking_threshold: Decimal | None = None
    reminder_days_before: tuple[int, ...] = DEFAULT_REMINDER_DAYS_BEFORE
    fine_fee_head_id: uuid.UUID | None = None
    accession_pattern: str = DEFAULT_ACCESSION_PATTERN
    member_no_pattern: str = DEFAULT_MEMBER_NO_PATTERN


def _bounded_int(value: object, bounds: tuple[int, int]) -> int | None:
    # bool is an int subclass: a stored `true` is malformed, not 1.
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    low, high = bounds
    return value if low <= value <= high else None


def _money(value: object, *, low: Decimal) -> Decimal | None:
    if not isinstance(value, str):
        return None
    try:
        amount = Decimal(value)
    except InvalidOperation:
        return None
    if not amount.is_finite() or not low <= amount <= MAX_MONEY:
        return None
    return amount if amount == round(amount, MONEY_PLACES) else None


def _reminder_days(value: object) -> tuple[int, ...] | None:
    if not isinstance(value, list) or len(value) > MAX_REMINDERS:
        return None
    days = {_bounded_int(day, REMINDER_DAY_BOUNDS) for day in value}
    valid = {day for day in days if day is not None}
    return tuple(sorted(valid, reverse=True)) if valid == days else None


def _uuid(value: object) -> uuid.UUID | None:
    try:
        return uuid.UUID(value) if isinstance(value, str) else None
    except ValueError:
        return None


def _pattern(value: object) -> str | None:
    return value if isinstance(value, str) and is_valid_pattern(value) else None


def library_settings_from(stored: object) -> LibrarySettings:
    """The effective policy for a stored value; absent or malformed keys take their default."""
    values: Mapping = stored if isinstance(stored, dict) else {}
    parsed: dict[str, Any] = {
        name: _bounded_int(values.get(name), bounds) for name, bounds in INT_BOUNDS.items()
    }
    parsed["overdue_rate_per_day"] = _money(values.get("overdue_rate_per_day"), low=Decimal("0"))
    for name in ("overdue_fine_cap", "blocking_threshold"):
        parsed[name] = _money(values.get(name), low=MIN_LIMIT)
    parsed["reminder_days_before"] = _reminder_days(values.get("reminder_days_before"))
    parsed["fine_fee_head_id"] = _uuid(values.get("fine_fee_head_id"))
    for name in ("accession_pattern", "member_no_pattern"):
        parsed[name] = _pattern(values.get(name))
    return LibrarySettings(**{name: value for name, value in parsed.items() if value is not None})


def library_settings() -> LibrarySettings:
    """The current tenant's policy."""
    row = TenantSettings.objects.first()
    return library_settings_from(row.library if row is not None else {})


def _as_json(value: Any) -> Any:
    if isinstance(value, Decimal):
        return f"{value:.{MONEY_PLACES}f}"
    if isinstance(value, uuid.UUID):
        return str(value)
    return list(value) if isinstance(value, tuple) else value


def settings_state(config: LibrarySettings) -> dict[str, Any]:
    """The policy as JSON, for the response and the audit row."""
    return {name: _as_json(value) for name, value in asdict(config).items()}


def settings_payload(config: LibrarySettings) -> dict[str, Any]:
    """The policy plus the fee heads a fine can post to: a librarian cannot list fee heads."""
    return {
        **settings_state(config),
        "fine_fee_head_options": [
            {"id": str(head.id), "code": head.code, "name": head.name} for head in fine_fee_heads()
        ],
    }


def _check_fine_head(sent: uuid.UUID | None, *, stored: uuid.UUID | None) -> None:
    # Re-sending the stored head passes even if it is no longer offered: a form sends it back.
    if sent is None or sent == stored:
        return
    if sent not in {head.id for head in fine_fee_heads()}:
        raise serializers.ValidationError({"fine_fee_head_id": [FINE_HEAD_REFUSED]})


def update_library_settings(
    *, tenant_id: uuid.UUID, changes: Mapping[str, Any], actor_id: uuid.UUID | None
) -> tuple[TenantSettings, LibrarySettings, LibrarySettings]:
    """Merge only the sent keys under the row lock; returns the row and the policy before and after.

    The caller holds the transaction.
    """
    row = lock_settings_row(tenant_id=tenant_id, actor_id=actor_id)
    before = dict(row.library) if isinstance(row.library, dict) else {}
    current = library_settings_from(before)
    _check_fine_head(changes.get("fine_fee_head_id"), stored=current.fine_fee_head_id)
    after = {**before, **{name: _as_json(value) for name, value in changes.items()}}
    row.library = after
    row.updated_by = actor_id
    row.save(update_fields=["library", "updated_by", "updated_at"])
    return row, current, library_settings_from(after)
