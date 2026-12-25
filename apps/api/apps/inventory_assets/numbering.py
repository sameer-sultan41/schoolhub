"""Asset tags and purchase-order numbers, rendered from a school's pattern.

The pattern mechanics are `fees_finance.numbering`'s: the counter's series is the pattern with
the sequence token blanked, so numbers that differ only in sequence share a counter and a new
year or prefix starts its own.
"""

from __future__ import annotations

import datetime
import re
import uuid
from collections.abc import Collection

from django.db.models import QuerySet, Value
from django.db.models.functions import Upper

from core.tenancy.models import Tenant
from core.tenancy.sequences import allocate_numbers

# `assets.asset_tag` and `purchase_orders.po_no` are varchar(50).
MAX_NUMBER_LENGTH = 50
# A pattern must still fit its column at this sequence.
LARGEST_CHECKED_SEQUENCE = 9_999_999
MAX_EXTRA_NUMBERS = 1000

# Only `seq` takes a width.
_TOKEN = re.compile(r"\{(year(?=\})|seq)(?::0(\d+)d)?\}")
_ALLOWED_TOKENS = {"year", "seq"}


def pattern_error(pattern: str) -> str | None:
    """Why ``pattern`` cannot number anything, or None when it can."""
    unknown = set(re.findall(r"\{(\w+)", pattern)) - _ALLOWED_TOKENS
    if unknown:
        return f"Unknown pattern token(s): {', '.join(sorted(unknown))}."
    tokens = list(_TOKEN.finditer(pattern))
    if "seq" not in {match.group(1) for match in tokens}:
        return "A numbering pattern must contain {seq}, or every record gets one number."
    if re.search(r"[{}]", _TOKEN.sub("", pattern)):
        return "Only {year}, {seq} and a zero-padded {seq:05d} may use braces."
    # Widths first: rendering a huge one would build the whole string.
    too_wide = any(int(match.group(2) or 0) > MAX_NUMBER_LENGTH for match in tokens)
    if too_wide or (
        len(_substitute(pattern, year="2000", sequence=LARGEST_CHECKED_SEQUENCE))
        > MAX_NUMBER_LENGTH
    ):
        return f"Numbers from this pattern can exceed {MAX_NUMBER_LENGTH} characters."
    return None


def _substitute(pattern: str, *, year: str, sequence: int | None) -> str:
    def replace(match: re.Match) -> str:
        name, width = match.group(1), match.group(2)
        if name == "year":
            return year
        if sequence is None:
            return ""
        return str(sequence).zfill(int(width)) if width else str(sequence)

    return _TOKEN.sub(replace, pattern)


def series_for(pattern: str, *, year: str) -> str:
    """The counter key: the pattern rendered with the sequence token blanked."""
    return _substitute(pattern, year=year, sequence=None)


def allocate_from_pattern(
    *, scope: str, pattern: str, tenant_id: uuid.UUID, on_date: datetime.date, count: int = 1
) -> list[str]:
    """The next ``count`` numbers of ``pattern``; the caller holds the transaction."""
    year = str(on_date.year)
    sequences = allocate_numbers(
        scope=scope, series=series_for(pattern, year=year), tenant_id=tenant_id, count=count
    )
    return [_substitute(pattern, year=year, sequence=sequence) for sequence in sequences]


def allocate_unused(
    *,
    scope: str,
    pattern: str,
    tenant_id: uuid.UUID,
    rows: QuerySet,
    field: str,
    count: int = 1,
    reserved: Collection[str] = (),
) -> list[str]:
    """The next ``count`` numbers of ``pattern`` that no row of ``rows`` holds in ``field``.

    Numbers in ``reserved``, given in upper case, are skipped too.
    The caller holds the transaction. The batch grows with the collisions, so a long run of
    taken numbers costs few queries but may leave a gap.
    """
    on_date = Tenant.objects.get(pk=tenant_id).local_date()
    numbers: list[str] = []
    batch = count
    while len(numbers) < count:
        candidates = allocate_from_pattern(
            scope=scope, pattern=pattern, tenant_id=tenant_id, on_date=on_date, count=batch
        )
        # As the unique constraints do: deleted rows count, letter case does not.
        used = (
            rows.alias(number_key=Upper(field))
            .filter(number_key__in=[Upper(Value(number)) for number in candidates])
            .values_list(field, flat=True)
        )
        taken = {number.upper() for number in used}
        taken |= {number.upper() for number in candidates if number.upper() in reserved}
        numbers.extend(number for number in candidates if number.upper() not in taken)
        batch = count - len(numbers) + min(2 * len(taken), MAX_EXTRA_NUMBERS)
    return numbers[:count]
