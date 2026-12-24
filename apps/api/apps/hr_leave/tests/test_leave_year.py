"""`leave_year_for` and `next_leave_year` (decision 5)."""

from __future__ import annotations

import datetime

from django.test import TestCase

from apps.hr_leave import leave_year
from apps.hr_leave.tests.factories import AcademicSessionFactory, TenantFactory, configure_hr
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_context


class LeaveYearTestCase(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_context(self.tenant.id):
            self.first = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=datetime.date(2025, 9, 1),
                end_date=datetime.date(2026, 6, 30),
            )
            self.second = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=datetime.date(2026, 7, 1),
                end_date=datetime.date(2027, 5, 31),
            )

    def year_for(self, day: datetime.date) -> leave_year.LeaveYear:
        with tenant_context(self.tenant.id):
            return leave_year.leave_year_for(day)

    def next_for(self, year: leave_year.LeaveYear) -> leave_year.LeaveYear | None:
        with tenant_context(self.tenant.id):
            return leave_year.next_leave_year(year)


class SessionBasisTests(LeaveYearTestCase):
    def test_leave_year_session_basis_uses_containing_session(self) -> None:
        self.assertEqual(
            self.year_for(datetime.date(2026, 7, 15)),
            (self.second.start_date, self.second.end_date),
        )
        self.assertEqual(
            self.year_for(datetime.date(2026, 6, 30)),
            (self.first.start_date, self.first.end_date),
        )

    def test_leave_year_session_gap_raises(self) -> None:
        with self.assertRaises(DomainRuleViolation) as caught:
            self.year_for(datetime.date(2027, 8, 1))

        self.assertIn("No leave year covers 2027-08-01", str(caught.exception.detail))
        self.assertIn("ask HR to set up the academic session", str(caught.exception.detail))

    def test_the_next_year_is_the_session_starting_the_day_after(self) -> None:
        self.assertEqual(
            self.next_for(leave_year.LeaveYear(self.first.start_date, self.first.end_date)),
            (self.second.start_date, self.second.end_date),
        )

    def test_the_next_year_is_none_until_its_session_exists(self) -> None:
        self.assertIsNone(
            self.next_for(leave_year.LeaveYear(self.second.start_date, self.second.end_date))
        )


class SessionGapTests(LeaveYearTestCase):
    def test_the_next_year_is_found_across_a_gap_between_sessions(self) -> None:
        with tenant_context(self.tenant.id):
            third = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=datetime.date(2027, 9, 1),
                end_date=datetime.date(2028, 6, 30),
            )
        ended = leave_year.LeaveYear(self.second.start_date, self.second.end_date)

        self.assertEqual(self.next_for(ended), (third.start_date, third.end_date))
        with self.assertRaises(DomainRuleViolation):
            self.year_for(datetime.date(2027, 7, 15))

    def test_the_earliest_later_session_wins(self) -> None:
        with tenant_context(self.tenant.id):
            AcademicSessionFactory(
                tenant=self.tenant,
                start_date=datetime.date(2028, 9, 1),
                end_date=datetime.date(2029, 6, 30),
            )
            nearer = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=datetime.date(2027, 9, 1),
                end_date=datetime.date(2028, 6, 30),
            )
        ended = leave_year.LeaveYear(self.second.start_date, self.second.end_date)

        self.assertEqual(self.next_for(ended), (nearer.start_date, nearer.end_date))


class FiscalBasisTests(LeaveYearTestCase):
    def test_leave_year_fiscal_basis_start_month_7(self) -> None:
        configure_hr(self.tenant, leave_year={"basis": "fiscal", "start_month": 7})

        self.assertEqual(
            self.year_for(datetime.date(2027, 3, 1)),
            (datetime.date(2026, 7, 1), datetime.date(2027, 6, 30)),
        )

    def test_the_start_month_defaults_to_july(self) -> None:
        configure_hr(self.tenant, leave_year={"basis": "fiscal"})

        self.assertEqual(
            self.year_for(datetime.date(2026, 7, 1)),
            (datetime.date(2026, 7, 1), datetime.date(2027, 6, 30)),
        )

    def test_a_january_start_is_the_calendar_year(self) -> None:
        configure_hr(self.tenant, leave_year={"basis": "fiscal", "start_month": 1})

        self.assertEqual(
            self.year_for(datetime.date(2026, 12, 31)),
            (datetime.date(2026, 1, 1), datetime.date(2026, 12, 31)),
        )

    def test_fiscal_ignores_sessions_and_never_has_a_gap(self) -> None:
        configure_hr(self.tenant, leave_year={"basis": "fiscal", "start_month": 7})

        year = self.year_for(datetime.date(2030, 1, 1))

        self.assertEqual(year, (datetime.date(2029, 7, 1), datetime.date(2030, 6, 30)))
        self.assertEqual(
            self.next_for(year), (datetime.date(2030, 7, 1), datetime.date(2031, 6, 30))
        )
