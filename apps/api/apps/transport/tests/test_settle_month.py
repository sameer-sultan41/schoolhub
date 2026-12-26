"""`settle_month` through sequences of invoice runs, route changes and cancellations.

`SimMonth` is September for one student, in memory. It works out what is owed in whole money
units a day, and never from the function under test.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Iterator
from dataclasses import dataclass, field, replace
from decimal import Decimal

from django.test import SimpleTestCase

from apps.fees_finance.models import StudentChargeStatus as Status
from apps.transport.billing import HeldCharge, MonthRide, NewCharge, settle_month
from apps.transport.settings.services import PartMonth

LAST_DAY = 30
WINDOW = (datetime.date(2026, 9, 1), datetime.date(2026, 9, LAST_DAY))
SETTLED = (Status.INVOICED, Status.WAIVED)
# A new route by its fee for one day; 100 a day is 3000.00 a month. None: no price yet.
ROUTES = {"up": 200, "down": 50, "same": 100, "unpriced": None}
# Two structures bill September itself. The runs of later months catch it up.
SEPTEMBER_RUNS = ("first", "second")
RUNS = (*SEPTEMBER_RUNS, "october", "november")
CANCELS = {f"cancel {run}": run for run in RUNS}
EVENTS = (*RUNS, *CANCELS, *ROUTES, "assign", "assign unpriced", "stop", "price", "waive")


@dataclass
class SimRide:
    start: int
    daily: int | None
    born: int
    end: int = LAST_DAY
    ride_id: uuid.UUID = field(default_factory=uuid.uuid4)
    status: Status | None = None
    amount: Decimal = Decimal(0)
    rate: Decimal = Decimal(0)
    invoice: str | None = None
    # Whether a run has seen this ride with a price, so the month owes for it.
    counts: bool = False

    @property
    def owes(self) -> int:
        return (self.end - self.start + 1) * (self.daily or 0)


class SimMonth:
    def __init__(
        self,
        *events: str,
        change_days: tuple[int, ...] = (11, 21),
        part_month: PartMonth = PartMonth.DAILY,
    ) -> None:
        self.part_month = part_month
        self.rides: list[SimRide] = []
        self.invoices: dict[str, int] = {}
        self.clock = 0
        self.expected = 0
        self.change_days = change_days
        for event in events:
            self.play(event)

    def copy(self) -> SimMonth:
        twin = SimMonth(change_days=self.change_days, part_month=self.part_month)
        twin.rides = [replace(ride) for ride in self.rides]
        twin.invoices = dict(self.invoices)
        twin.clock = self.clock
        return twin

    def can(self, event: str) -> bool:
        if event in RUNS:
            return event not in self.invoices
        if event in CANCELS:
            return CANCELS[event] in self.invoices
        if event in ROUTES or event == "stop":
            return bool(self.rides and self.change_days)
        if event.startswith("assign"):
            return not self.rides
        if event == "price":
            return any(ride.daily is None for ride in self.rides)
        return any(ride.status == Status.PENDING for ride in self.rides)

    def play(self, event: str) -> int:
        """Apply one event; returns what a run billed for September."""
        self.clock += 1
        if event in RUNS:
            return self.bill(event)
        if event in CANCELS:
            self.cancel(CANCELS[event])
        elif event in ROUTES:
            day, *rest = self.change_days
            self.change_days = tuple(rest)
            self.rides[-1].end = day - 1
            self.rides.append(SimRide(start=day, daily=ROUTES[event], born=self.clock))
        elif event == "stop":
            self.rides[-1].end = self.change_days[0] - 1
            self.change_days = ()
        elif event.startswith("assign"):
            start = 1 if self.change_days[0] == 11 else 16
            daily = 100 if event == "assign" else None
            self.rides.append(SimRide(start=start, daily=daily, born=self.clock))
        elif event == "price":
            for ride in self.rides:
                ride.daily = ride.daily or 100
        else:
            next(r for r in self.rides if r.status == Status.PENDING).status = Status.WAIVED
        return 0

    def cancel(self, run: str) -> None:
        del self.invoices[run]
        for ride in self.rides:
            if ride.invoice == run and ride.status == Status.INVOICED:
                ride.status, ride.invoice = Status.PENDING, None

    def cancel_everything(self) -> None:
        for run in list(self.invoices):
            self.cancel(run)

    def last_look(self, run: str) -> int:
        """When another run last settled September. Only asked while it has an invoice."""
        return max(at for other, at in self.invoices.items() if other != run)

    def decide(self, run: str) -> dict[uuid.UUID, NewCharge]:
        seen = None if run in SEPTEMBER_RUNS else self.last_look(run)
        return settle_month(
            [
                MonthRide(
                    assignment_id=ride.ride_id,
                    start=datetime.date(2026, 9, ride.start),
                    end=datetime.date(2026, 9, ride.end),
                    price=None if ride.daily is None else Decimal(ride.daily * LAST_DAY),
                    charge=ride.status and HeldCharge(ride.status, ride.amount, ride.rate),
                    passed_over=ride.status is None and seen is not None and seen > ride.born,
                )
                for ride in self.rides
            ],
            window=WINDOW,
            part_month=self.part_month,
        )

    def owed_by(self, rides: list[SimRide]) -> int:
        """The month's debt for ``rides``: by days ridden, or the earliest one's full price."""
        if self.part_month == PartMonth.DAILY:
            return sum(ride.owes for ride in rides)
        priced = [ride for ride in rides if ride.daily is not None]
        return min(priced, key=lambda ride: ride.start).daily * LAST_DAY if priced else 0

    def reaches(self, run: str) -> bool:
        """A later month's run looks at September only while an invoice of September stands."""
        return run in SEPTEMBER_RUNS or any(own in self.invoices for own in SEPTEMBER_RUNS)

    def expected_after(self, run: str) -> int:
        """What must be settled after ``run``: the month's debt, or what was settled if more."""
        if not self.reaches(run):
            return self.settled()
        for ride in self.rides:
            is_new = run in SEPTEMBER_RUNS or ride.born > self.last_look(run)
            ride.counts = ride.counts or (ride.daily is not None and is_new)
        return max(self.owed_by([ride for ride in self.rides if ride.counts]), self.settled())

    def bill(self, run: str) -> int:
        before = self.settled()
        self.expected = self.expected_after(run)
        if self.reaches(run):
            charges = self.decide(run)
            for ride in self.rides:
                if ride.status in SETTLED:
                    continue
                new = charges.get(ride.ride_id)
                if new is None:
                    ride.status = None
                    continue
                ride.amount, ride.rate = new.amount, new.rate
                ride.status = Status.INVOICED if new.amount else Status.COVERED
                ride.invoice = run if new.amount else None
        self.invoices[run] = self.clock
        return self.settled() - before

    def settled(self) -> int:
        return int(sum(ride.amount for ride in self.rides if ride.status in SETTLED))

    def waived(self) -> int:
        return int(sum(ride.amount for ride in self.rides if ride.status == Status.WAIVED))


# Where the enumeration starts, so that four more events reach the long cases.
OPENINGS = (
    (("assign",), (11, 21)),
    (("assign", "first"), (11, 21)),
    (("assign", "first", "unpriced", "second"), (11, 21)),
    (("assign", "first", "same", "second", "up", "october"), (11, 21)),
    (("first", "assign", "october"), (21, 26)),
    (("first", "assign unpriced", "october"), (21, 26)),
)
# A full month has fewer outcomes, so a shorter walk keeps the file quick.
DEPTHS = {PartMonth.DAILY: 4, PartMonth.FULL_MONTH: 3}


def runs_reached(month: SimMonth, depth: int, path: tuple[str, ...] = ()) -> Iterator:
    """Every invoice run within ``depth`` events: the path to it and the month after it."""
    if depth == 0:
        return
    for event in EVENTS:
        if not month.can(event):
            continue
        after = month.copy()
        after.play(event)
        if event in RUNS:
            yield (*path, event), after
        yield from runs_reached(after, depth - 1, (*path, event))


class EverySequenceTests(SimpleTestCase):
    def test_each_run_keeps_the_rules_of_a_month(self) -> None:
        for part_month, depth in DEPTHS.items():
            checked = 0
            for events, change_days in OPENINGS:
                opening = SimMonth(*events, change_days=change_days, part_month=part_month)
                for path, month in runs_reached(opening, depth):
                    checked += 1
                    where = f"{part_month}: {events} then {path}"
                    if month.settled() != month.expected:
                        self.fail(f"{where}: settled {month.settled()}, expected {month.expected}")
                    self.check_a_repeat_changes_nothing(month, path[-1], where)
                    self.check_starting_over_bills_what_is_owed(month, where)
            # Guards the walk itself: a mistake in `can` would leave nothing to check.
            self.assertGreater(checked, 100)

    def check_a_repeat_changes_nothing(self, month: SimMonth, run: str, where: str) -> None:
        if month.reaches(run) and any(new.amount for new in month.decide(run).values()):
            self.fail(f"{where}: running again bills more")

    def check_starting_over_bills_what_is_owed(self, month: SimMonth, where: str) -> None:
        again = month.copy()
        again.cancel_everything()
        owed = max(again.owed_by(again.rides), again.waived())
        again.play("first")
        if again.settled() != owed:
            self.fail(f"{where}: starting over settles {again.settled()}, owed {owed}")


class NamedSequenceTests(SimpleTestCase):
    """The sequences that were billed wrongly, with their amounts."""

    def check(self, *events: str, billed: int, settled: int, days=(11, 21)) -> None:
        month = SimMonth(*events[:-1], change_days=days)

        self.assertEqual(month.play(events[-1]), billed)
        self.assertEqual(month.settled(), settled)

    def test_the_first_invoice_is_regenerated_after_a_route_change(self) -> None:
        self.check(
            *("assign", "first", "up", "october", "cancel first", "first"),
            billed=3000,
            settled=5000,
        )

    def test_a_released_catch_up_is_billed_after_a_second_structure(self) -> None:
        self.check(
            *("first", "assign", "october", "second", "cancel october", "october"),
            billed=1500,
            settled=1500,
            days=(21, 26),
        )

    def test_a_covered_ride_counts_when_the_next_change_costs_more(self) -> None:
        self.check(
            *("assign", "first", "same", "second", "up", "october"), billed=1000, settled=4000
        )

    def test_a_covered_ride_is_billed_when_its_cover_is_released(self) -> None:
        self.check(
            *("first", "assign", "october", "same", "second", "cancel october", "october"),
            billed=1500,
            settled=1500,
            days=(21, 26),
        )

    def test_a_late_price_is_not_billed_through_the_next_change(self) -> None:
        self.check(
            *("assign", "first", "unpriced", "second", "price", "up", "october"),
            billed=0,
            settled=3000,
        )

    def test_a_price_set_after_a_catch_up_run_is_not_billed_by_the_next(self) -> None:
        self.check(
            *("first", "assign unpriced", "october", "price", "november"),
            billed=0,
            settled=0,
            days=(21, 26),
        )


class SettleMonthTests(SimpleTestCase):
    def test_a_covered_ride_keeps_the_price_it_was_covered_at(self) -> None:
        """Its route's fee doubled after an invoice had paid for its days."""
        paid = HeldCharge(Status.INVOICED, amount=Decimal(3000), rate=Decimal(3000))
        covered = HeldCharge(Status.COVERED, amount=Decimal(0), rate=Decimal(3000))
        old = MonthRide(
            uuid.uuid4(), WINDOW[0], datetime.date(2026, 9, 10), Decimal(3000), charge=paid
        )
        new = MonthRide(
            uuid.uuid4(), datetime.date(2026, 9, 11), None, Decimal(6000), charge=covered
        )

        charges = settle_month([old, new], window=WINDOW, part_month=PartMonth.DAILY)

        self.assertEqual(
            charges, {new.assignment_id: NewCharge(amount=Decimal(0), rate=Decimal(3000))}
        )

    def test_what_a_removed_ride_was_charged_counts(self) -> None:
        ride = MonthRide(uuid.uuid4(), WINDOW[0], None, Decimal(3000))

        charges = settle_month(
            [ride],
            window=WINDOW,
            part_month=PartMonth.DAILY,
            charged_to_removed=Decimal(1000),
        )

        self.assertEqual(charges[ride.assignment_id].amount, Decimal(2000))
