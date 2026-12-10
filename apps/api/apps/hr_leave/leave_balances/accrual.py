"""What a staff member has accrued of a leave type's quota in one leave year (decision 6).

Entitlement is computed, never incremented: ``entitled = accrued(...) + adjustment_days``.
Both rules round down to half a day, so a re-run on the same day gives the same number.

- ``annual``: the full quota, prorated by the days left in the year from the joining date
  when the person joined inside it.
- ``monthly``: ``quota x completed months / 12``, counted from the later of the year start
  and the joining date up to ``as_of``.
"""

from __future__ import annotations

import datetime
from decimal import ROUND_FLOOR, Decimal
from typing import TYPE_CHECKING

from apps.attendance.models import AccrualFrequency, LeavePolicy

if TYPE_CHECKING:
    from apps.hr_leave.leave_year import LeaveYear
    from apps.staff_management.models import Staff

MONTHS_IN_YEAR = 12
ONE_DAY = datetime.timedelta(days=1)
STEP = Decimal("0.5")
ONE_PLACE = Decimal("0.1")


def round_down_to_half(value: Decimal) -> Decimal:
    """``value`` rounded down to the nearest half day, to the column's one decimal place."""
    steps = (value / STEP).to_integral_value(rounding=ROUND_FLOOR)
    return (steps * STEP).quantize(ONE_PLACE)


def completed_months(start: datetime.date, end_exclusive: datetime.date) -> int:
    """Whole months from ``start`` up to (not including) ``end_exclusive``; never negative."""
    if end_exclusive <= start:
        return 0
    months = (end_exclusive.year - start.year) * 12 + end_exclusive.month - start.month
    if end_exclusive.day < start.day:
        months -= 1
    return max(months, 0)


def accrued_days(
    *, policy: LeavePolicy, staff: Staff, year: LeaveYear, as_of: datetime.date
) -> Decimal:
    """Days of the quota accrued for ``staff`` in ``year`` as of ``as_of``."""
    quota = policy.annual_quota_days
    if staff.joining_date > year.end:
        return Decimal(0).quantize(ONE_PLACE)
    if policy.accrual_frequency == AccrualFrequency.MONTHLY:
        counted_from = max(year.start, staff.joining_date)
        months = completed_months(counted_from, min(as_of, year.end) + ONE_DAY)
        return round_down_to_half(quota * min(months, MONTHS_IN_YEAR) / MONTHS_IN_YEAR)
    if staff.joining_date <= year.start:
        return round_down_to_half(quota)
    days_in_year = (year.end - year.start).days + 1
    days_employed = (year.end - staff.joining_date).days + 1
    return round_down_to_half(quota * days_employed / days_in_year)
