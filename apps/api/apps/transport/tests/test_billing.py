"""What a month of riding costs (`transport/billing.py`), with no database."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal

from django.test import SimpleTestCase

from apps.transport.billing import Ride, month_amounts, new_charges
from apps.transport.settings.services import PartMonth

# June has 30 days, May has 31.
JUNE = (datetime.date(2026, 6, 1), datetime.date(2026, 6, 30))
MAY = (datetime.date(2026, 5, 1), datetime.date(2026, 5, 31))


def ride(start: str, end: str | None = None, *, rate: str = "3000.00") -> Ride:
    return Ride(
        assignment_id=uuid.uuid4(),
        start=datetime.date.fromisoformat(start),
        end=datetime.date.fromisoformat(end) if end else None,
        rate=Decimal(rate),
    )


class MonthAmountsTests(SimpleTestCase):
    def amounts(self, *rides: Ride, window=JUNE, part_month=PartMonth.DAILY) -> list[Decimal]:
        """Each ride's amount, in the order given."""
        owed = month_amounts(rides, window=window, part_month=part_month)
        self.assertEqual(set(owed), {each.assignment_id for each in rides})
        return [owed[each.assignment_id] for each in rides]

    def test_a_ride_from_the_16th_of_a_30_day_month_owes_half(self) -> None:
        self.assertEqual(self.amounts(ride("2026-06-16")), [Decimal("1500.00")])

    def test_one_day_of_a_31_day_month_owes_one_thirty_first(self) -> None:
        one_day = ride("2026-05-20", "2026-05-20", rate="3100.00")

        self.assertEqual(self.amounts(one_day, window=MAY), [Decimal("100.00")])

    def test_a_ride_through_the_whole_month_owes_the_full_rate(self) -> None:
        self.assertEqual(self.amounts(ride("2026-04-01", "2026-09-30")), [Decimal("3000.00")])

    def test_two_rides_split_the_month_by_their_own_rates(self) -> None:
        first = ride("2026-06-01", "2026-06-10")
        second = ride("2026-06-11", "2026-06-30", rate="6000.00")

        self.assertEqual(self.amounts(first, second), [Decimal("1000.00"), Decimal("4000.00")])

    def test_full_month_charges_only_the_earliest_ride(self) -> None:
        first = ride("2026-06-01", "2026-06-10")
        second = ride("2026-06-11", "2026-06-30", rate="6000.00")

        self.assertEqual(
            self.amounts(second, first, part_month=PartMonth.FULL_MONTH),
            [Decimal("0.00"), Decimal("3000.00")],
        )

    def test_full_month_ignores_a_ride_that_ended_before_the_window(self) -> None:
        earlier = ride("2026-05-01", "2026-05-31")
        this_month = ride("2026-06-16", rate="6000.00")

        self.assertEqual(
            self.amounts(earlier, this_month, part_month=PartMonth.FULL_MONTH),
            [Decimal("0.00"), Decimal("6000.00")],
        )

    def test_a_session_starting_on_the_15th_owes_the_full_rate(self) -> None:
        window = (datetime.date(2026, 6, 15), datetime.date(2026, 6, 30))

        self.assertEqual(self.amounts(ride("2026-06-15"), window=window), [Decimal("3000.00")])

    def test_a_ride_outside_the_window_owes_nothing(self) -> None:
        for outside in (ride("2026-07-01"), ride("2026-04-01", "2026-05-31")):
            for part_month in PartMonth:
                with self.subTest(start=outside.start, part_month=part_month):
                    self.assertEqual(
                        self.amounts(outside, part_month=part_month), [Decimal("0.00")]
                    )

    def test_a_part_month_is_rounded_to_two_places(self) -> None:
        # 1000 x 1 / 30 = 33.333...
        self.assertEqual(self.amounts(ride("2026-06-30", rate="1000.00")), [Decimal("33.33")])


class NewChargesTests(SimpleTestCase):
    """The amounts each unsettled ride is charged, in order."""

    def charge(self, owed: list[str], *, settled: list[str], charged: str) -> list[Decimal]:
        """`owed` are the unsettled rides' amounts, `settled` those of rides already charged."""
        ids = [uuid.uuid4() for _ in [*settled, *owed]]
        amounts = dict(zip(ids, map(Decimal, [*settled, *owed]), strict=True))
        unsettled = ids[len(settled) :]
        charges = new_charges(owed=amounts, unsettled=unsettled, charged=Decimal(charged))
        return [charges[ride_id] for ride_id in unsettled]

    def test_a_route_change_charges_only_what_the_month_still_owes(self) -> None:
        self.assertEqual(
            self.charge(["4000"], settled=["1000"], charged="3000"), [Decimal("2000.00")]
        )

    def test_a_month_already_charged_in_full_adds_nothing(self) -> None:
        self.assertEqual(self.charge(["1000"], settled=["1000"], charged="3000"), [Decimal("0.00")])

    def test_unsettled_rides_are_charged_what_each_owes(self) -> None:
        self.assertEqual(
            self.charge(["1000", "4000"], settled=[], charged="0"),
            [Decimal("1000.00"), Decimal("4000.00")],
        )

    def test_the_last_ride_takes_what_a_settled_one_was_not_charged(self) -> None:
        # The settled ride owes 4000 and was charged 2000 while the other held 3000.
        self.assertEqual(
            self.charge(["1000"], settled=["4000"], charged="2000"), [Decimal("3000.00")]
        )

    def test_no_unsettled_ride_charges_nothing(self) -> None:
        self.assertEqual(self.charge([], settled=["4000"], charged="2000"), [])
