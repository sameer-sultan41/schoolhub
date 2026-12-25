"""What a month of riding costs. Pure: no queries, no writes (transport.md §20)."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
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


def new_charges(
    *, owed: Mapping[UUID, Decimal], unsettled: Sequence[UUID], charged: Decimal
) -> dict[UUID, Decimal]:
    """What to charge each ``unsettled`` ride, given what the month has already ``charged``.

    The month never passes what its rides owe. The last ride takes all that is left: a ride
    charged earlier may hold less than it owes, because another ride's charge covered it then.
    """
    remaining = max(sum(owed.values(), ZERO) - charged, ZERO)
    charges: dict[UUID, Decimal] = {}
    for ride_id in unsettled:
        last = ride_id == unsettled[-1]
        charges[ride_id] = quantize_money(remaining if last else min(owed[ride_id], remaining))
        remaining -= charges[ride_id]
    return charges
