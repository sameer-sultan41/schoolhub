"""What a month of riding costs. Pure: no queries, no writes (transport.md §20)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from uuid import UUID

from apps.transport.settings.services import PartMonth
from core.money import ZERO, quantize_money


@dataclass(frozen=True)
class Ride:
    """One assignment's dates, both inclusive, and its full-month price."""

    assignment_id: UUID
    start: date
    end: date | None
    rate: Decimal


def _days_ridden(ride: Ride, window: tuple[date, date]) -> int:
    first, last = window
    end = last if ride.end is None else min(ride.end, last)
    return max((end - max(ride.start, first)).days + 1, 0)


def month_amounts(
    rides: Sequence[Ride], *, window: tuple[date, date], part_month: PartMonth
) -> dict[UUID, Decimal]:
    """What each of one student's rides owes for ``window``, a month clamped to the session.

    ``full_month`` charges the earliest ride of the month in full and the others nothing.
    """
    amounts = {ride.assignment_id: ZERO for ride in rides}
    ridden = [ride for ride in rides if _days_ridden(ride, window) > 0]
    if not ridden:
        return amounts

    if part_month == PartMonth.FULL_MONTH:
        first = min(ridden, key=lambda ride: ride.start)
        amounts[first.assignment_id] = quantize_money(first.rate)
        return amounts

    days_in_window = (window[1] - window[0]).days + 1
    for ride in ridden:
        amounts[ride.assignment_id] = quantize_money(
            ride.rate * _days_ridden(ride, window) / days_in_window
        )
    return amounts


def new_charge(*, ride_amount: Decimal, month_owed: Decimal, month_charged: Decimal) -> Decimal:
    """What to charge for one ride, so the month's charges never pass what its rides owe."""
    return quantize_money(min(ride_amount, max(month_owed - month_charged, ZERO)))
