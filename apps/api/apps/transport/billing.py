"""What a month of riding costs. Pure: no queries, no writes (transport.md §20)."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from uuid import UUID

from apps.fees_finance.models import StudentChargeStatus
from apps.transport.settings.services import PartMonth
from core.money import ZERO, quantize_money

# Charges a run cannot change.
SETTLED = (StudentChargeStatus.INVOICED, StudentChargeStatus.WAIVED)


@dataclass(frozen=True)
class Ride:
    """One assignment's dates, both inclusive, and its full-month price."""

    assignment_id: UUID
    start: date
    end: date | None
    rate: Decimal


@dataclass(frozen=True)
class HeldCharge:
    """The live charge a ride already has for the month. ``rate`` is its full-month price."""

    status: str
    amount: Decimal
    rate: Decimal


@dataclass(frozen=True)
class MonthRide:
    """One ride as a run finds it. ``price`` is today's; None when nothing is priced."""

    assignment_id: UUID
    start: date
    end: date | None
    price: Decimal | None
    charge: HeldCharge | None = None
    # This run bills a later month, and an earlier run found nothing to charge the ride.
    passed_over: bool = False

    @property
    def is_settled(self) -> bool:
        return self.charge is not None and self.charge.status in SETTLED

    @property
    def is_covered(self) -> bool:
        return self.charge is not None and self.charge.status == StudentChargeStatus.COVERED


@dataclass(frozen=True)
class NewCharge:
    """What a ride is charged now. An ``amount`` of zero: other charges cover what it owes."""

    amount: Decimal
    rate: Decimal


@dataclass(frozen=True)
class MonthReview:
    """One student's month: what it comes to, and what a run would charge for it now."""

    owed: Decimal
    charges: dict[UUID, NewCharge]
    # A ride the month does not count, because it has no price today.
    no_price: bool
    # A ride the month does not count, because an earlier run passed it over.
    passed_over: bool

    @property
    def unbilled(self) -> Decimal:
        return sum((new.amount for new in self.charges.values()), ZERO)


def _days_ridden(ride: Ride | MonthRide, window: tuple[date, date]) -> int:
    first, last = window
    end = last if ride.end is None else min(ride.end, last)
    return max((end - max(ride.start, first)).days + 1, 0)


def month_amounts(
    rides: Sequence[Ride], *, window: tuple[date, date], part_month: PartMonth
) -> dict[UUID, Decimal]:
    """What each of one student's rides owes for ``window``, a month clamped to the session.

    ``full_month`` charges the earliest ride of the month in full and the others nothing.
    ``daily`` rounds the total once, and the ride that owes most takes the difference, so equal
    prices add up to a whole month's.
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
    total = ZERO
    for ride in ridden:
        price_of_days = ride.rate * _days_ridden(ride, window)
        total += price_of_days
        amounts[ride.assignment_id] = quantize_money(price_of_days / days_in_window)
    difference = quantize_money(total / days_in_window) - sum(amounts.values(), ZERO)
    largest = max(ridden, key=lambda ride: (amounts[ride.assignment_id], ride.start))
    amounts[largest.assignment_id] += difference
    return amounts


def _rates(rides: Sequence[MonthRide], charged: Decimal) -> dict[UUID, Decimal]:
    """The full-month price of each ride the month counts; see `settle_month`."""
    rates: dict[UUID, Decimal] = {}
    for ride in rides:
        if ride.charge is not None and (ride.is_settled or (ride.is_covered and charged > ZERO)):
            rates[ride.assignment_id] = ride.charge.rate
        elif ride.price is not None and not ride.passed_over:
            rates[ride.assignment_id] = ride.price
    return rates


def _settled(rides: Sequence[MonthRide], charged_to_removed: Decimal) -> Decimal:
    settled = [ride.charge.amount for ride in rides if ride.charge and ride.is_settled]
    return sum(settled, charged_to_removed)


def _owed(
    rides: Sequence[MonthRide],
    rates: Mapping[UUID, Decimal],
    *,
    window: tuple[date, date],
    part_month: PartMonth,
) -> dict[UUID, Decimal]:
    counted = [
        Ride(ride.assignment_id, ride.start, ride.end, rates[ride.assignment_id])
        for ride in rides
        if ride.assignment_id in rates
    ]
    return month_amounts(counted, window=window, part_month=part_month)


def settle_month(
    rides: Sequence[MonthRide],
    *,
    window: tuple[date, date],
    part_month: PartMonth,
    charged_to_removed: Decimal = ZERO,
) -> dict[UUID, NewCharge]:
    """Decide one student's month: the charge of every ride that owes something and is not settled.

    An open charge of a ride that is not in the result is no longer owed.
    ``charged_to_removed`` is the settled charges of rides since removed.

    The month owes what its rides add up to, less what is settled. Left out is a ride that an
    earlier run passed over: it had no price then, or owed nothing by the rule then in force. A
    settled charge counts at its own price, and so does a covered one while anything in the
    month is settled. The last ride takes all that is left, because a settled charge may hold
    less than its ride now owes.

    Always true (ADR-0052):
    - the month's live charges never exceed what its rides add up to, unless they already did;
    - a later month's run never bills a ride that an earlier run passed over;
    - cancelling every invoice of the month and running it again charges exactly what is owed,
      or what was waived if that is more;
    - running again with nothing changed charges nothing.
    """
    charged = _settled(rides, charged_to_removed)
    rates = _rates(rides, charged)
    owed = _owed(rides, rates, window=window, part_month=part_month)

    remaining = max(sum(owed.values(), ZERO) - charged, ZERO)
    unsettled = [
        ride for ride in rides if not ride.is_settled and owed.get(ride.assignment_id, ZERO) > ZERO
    ]
    # Covered rides come last, so the line names the ride that is new.
    unsettled.sort(key=lambda ride: ride.is_covered)
    charges: dict[UUID, NewCharge] = {}
    for ride in unsettled:
        ride_id = ride.assignment_id
        amount = remaining if ride is unsettled[-1] else min(owed[ride_id], remaining)
        charges[ride_id] = NewCharge(amount=quantize_money(amount), rate=rates[ride_id])
        remaining -= amount
    return charges


def review_month(
    rides: Sequence[MonthRide],
    *,
    window: tuple[date, date],
    part_month: PartMonth,
    charged_to_removed: Decimal = ZERO,
) -> MonthReview:
    """`settle_month`'s decision with what it was based on."""
    rates = _rates(rides, _settled(rides, charged_to_removed))
    ridden = [ride for ride in rides if _days_ridden(ride, window) > 0]
    left_out = [ride for ride in ridden if ride.assignment_id not in rates]
    if part_month == PartMonth.FULL_MONTH and len(left_out) < len(ridden):
        # One priced ride pays for the whole month.
        left_out = []
    return MonthReview(
        owed=sum(_owed(rides, rates, window=window, part_month=part_month).values(), ZERO),
        charges=settle_month(
            rides, window=window, part_month=part_month, charged_to_removed=charged_to_removed
        ),
        no_price=any(ride.price is None for ride in left_out),
        # A ride priced at zero is free: nothing was missed.
        passed_over=any(ride.price is not None and ride.price != ZERO for ride in left_out),
    )
