"""Employee-number generation: pattern validation, rendering, and allocation.

The pattern mechanics are `core.tenancy.number_patterns`' (ADR-0047).
"""

from __future__ import annotations

import uuid
from datetime import date

from django.db import transaction

from apps.staff_management.services import _tenant_settings
from core.tenancy import number_patterns
from core.tenancy.sequences import allocate_number

# The names a pattern may use besides `seq`.
_PATTERN_TOKENS = ("campus", "year")

_DEFAULT_PATTERN = "EMP-{year}-{seq:04d}"


def assert_pattern_tokens_valid(pattern: str) -> None:
    """Reject a pattern containing a `{...}` block that isn't a known token."""
    number_patterns.assert_pattern_is_valid(
        pattern, field="employee_number_pattern", tokens=_PATTERN_TOKENS, require_seq=False
    )


def _values(*, campus_code: str, joining_date: date) -> dict[str, str]:
    return {"campus": campus_code, "year": str(joining_date.year)}


def employee_number_series(*, pattern: str, campus_code: str, joining_date: date) -> str:
    """The counter's series key (`number_patterns.series_for`)."""
    return number_patterns.series_for(
        pattern, values=_values(campus_code=campus_code, joining_date=joining_date)
    )


def render_employee_number(
    *, pattern: str, campus_code: str, joining_date: date, sequence: int
) -> str:
    return number_patterns.render(
        pattern,
        values=_values(campus_code=campus_code, joining_date=joining_date),
        sequence=sequence,
    )


@transaction.atomic
def allocate_employee_number(*, campus, joining_date: date, tenant_id: uuid.UUID) -> str:
    """Generate and reserve the next employee number for ``campus``/``joining_date``.

    Must run inside the same transaction as the Staff insert — allocate_number
    asserts this — so a create that fails afterward does not burn the number.
    """
    tenant_settings = _tenant_settings(tenant_id)
    pattern = (tenant_settings.get("employee_number_pattern") or _DEFAULT_PATTERN).strip()
    if not pattern:
        pattern = _DEFAULT_PATTERN
    assert_pattern_tokens_valid(pattern)

    series = employee_number_series(
        pattern=pattern, campus_code=campus.code, joining_date=joining_date
    )
    sequence = allocate_number(scope="employee_number", series=series, tenant_id=tenant_id)
    return render_employee_number(
        pattern=pattern, campus_code=campus.code, joining_date=joining_date, sequence=sequence
    )
