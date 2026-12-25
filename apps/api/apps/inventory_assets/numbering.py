"""Asset tags and purchase-order numbers, rendered from a school's pattern.

The substitution and the counter keys are `core.tenancy.number_patterns`' (ADR-0047). This module
adds the column's length limit, a message instead of an error, and allocation of several at once.
"""

from __future__ import annotations

import datetime
import re
import uuid

from core.tenancy import number_patterns
from core.tenancy.sequences import allocate_numbers

# `assets.asset_tag` and `purchase_orders.po_no` are varchar(50).
MAX_NUMBER_LENGTH = 50
# A pattern must still fit its column at this sequence.
LARGEST_CHECKED_SEQUENCE = 9_999_999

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
        len(
            number_patterns.render(
                pattern, values={"year": "2000"}, sequence=LARGEST_CHECKED_SEQUENCE
            )
        )
        > MAX_NUMBER_LENGTH
    ):
        return f"Numbers from this pattern can exceed {MAX_NUMBER_LENGTH} characters."
    return None


def allocate_from_pattern(
    *, scope: str, pattern: str, tenant_id: uuid.UUID, on_date: datetime.date, count: int = 1
) -> list[str]:
    """The next ``count`` numbers of ``pattern``; the caller holds the transaction."""
    values = {"year": str(on_date.year)}
    sequences = allocate_numbers(
        scope=scope,
        series=number_patterns.series_for(pattern, values=values),
        tenant_id=tenant_id,
        count=count,
    )
    return [
        number_patterns.render(pattern, values=values, sequence=sequence) for sequence in sequences
    ]
