"""Named periods and the dates they are compared with."""

from __future__ import annotations

import datetime

from django.test import SimpleTestCase, TestCase

from apps.reporting_analytics.catalog.periods import (
    NoMatchingTerm,
    compared_range,
    resolve_period,
)
from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    TenantFactory,
    TermFactory,
)
from core.tenancy.context import tenant_context
from core.tenancy.models import Tenant

d = datetime.date


class CalendarPeriodTests(SimpleTestCase):
    def test_names_resolve_from_the_given_day(self) -> None:
        on = d(2026, 3, 31)
        cases = {
            "today": (on, on),
            "yesterday": (d(2026, 3, 30), d(2026, 3, 30)),
            "last_7_days": (d(2026, 3, 25), on),
            "last_30_days": (d(2026, 3, 2), on),
            "this_month": (d(2026, 3, 1), on),
            "last_month": (d(2026, 2, 1), d(2026, 2, 28)),
        }
        for name, expected in cases.items():
            with self.subTest(name):
                self.assertEqual(resolve_period({"name": name}, on=on, tenant=Tenant()), expected)

    def test_months_at_the_turn_of_the_year(self) -> None:
        self.assertEqual(
            resolve_period({"name": "this_month"}, on=d(2026, 12, 5), tenant=Tenant()),
            (d(2026, 12, 1), d(2026, 12, 31)),
        )
        self.assertEqual(
            resolve_period({"name": "last_month"}, on=d(2026, 1, 5), tenant=Tenant()),
            (d(2025, 12, 1), d(2025, 12, 31)),
        )

    def test_custom_takes_a_range_or_one_date(self) -> None:
        start, end = d(2026, 1, 1), d(2026, 1, 9)
        for period, expected in (
            ({"name": "custom", "start_date": start, "end_date": end}, (start, end)),
            ({"name": "custom", "date": end}, (end, end)),
        ):
            with self.subTest(period):
                self.assertEqual(resolve_period(period, on=end, tenant=Tenant()), expected)

    def test_compared_ranges(self) -> None:
        cases = (
            # The same number of days, ending the day before.
            ("previous_period", "custom", (2026, 3, 8), (2026, 3, 14), (2026, 3, 1), (2026, 3, 7)),
            # A month is compared with the whole month before, whatever its length.
            (
                "previous_period",
                "this_month",
                (2026, 3, 1),
                (2026, 3, 31),
                (2026, 2, 1),
                (2026, 2, 28),
            ),
            (
                "previous_period",
                "last_month",
                (2026, 3, 1),
                (2026, 3, 31),
                (2026, 2, 1),
                (2026, 2, 28),
            ),
            ("previous_year", "custom", (2026, 3, 1), (2026, 3, 31), (2025, 3, 1), (2025, 3, 31)),
            # Whole Februaries, from and to a leap year.
            ("previous_year", "custom", (2024, 2, 1), (2024, 2, 29), (2023, 2, 1), (2023, 2, 28)),
            ("previous_year", "custom", (2025, 2, 1), (2025, 2, 28), (2024, 2, 1), (2024, 2, 29)),
            ("previous_year", "custom", (2024, 2, 29), (2024, 3, 5), (2023, 2, 28), (2023, 3, 5)),
        )
        for compare, name, start, end, want_start, want_end in cases:
            with self.subTest(compare=compare, name=name, start=start):
                self.assertEqual(
                    compared_range(compare, name, d(*start), d(*end), tenant=Tenant()),
                    (d(*want_start), d(*want_end)),
                )


class TermPeriodTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_context(self.tenant.id):
            old = self._session("2025-26", d(2025, 4, 1), d(2026, 3, 31))
            new = self._session("2026-27", d(2026, 4, 1), d(2027, 3, 31))
            self._term(old, d(2025, 10, 1), d(2026, 3, 20))
            self._term(new, d(2026, 4, 1), d(2026, 8, 31))
            self._term(new, d(2026, 9, 10), d(2027, 3, 31))

    def _session(self, name: str, start: datetime.date, end: datetime.date):
        return AcademicSessionFactory(tenant=self.tenant, name=name, start_date=start, end_date=end)

    def _term(self, session, start: datetime.date, end: datetime.date):
        return TermFactory(
            tenant=self.tenant, academic_session=session, start_date=start, end_date=end
        )

    def _resolve(self, name: str, on: datetime.date) -> tuple[datetime.date, datetime.date]:
        with tenant_context(self.tenant.id):
            return resolve_period({"name": name}, on=on, tenant=self.tenant)

    def test_last_term_resolves_previous_term(self) -> None:
        self.assertEqual(
            self._resolve("last_term", d(2026, 10, 1)), (d(2026, 4, 1), d(2026, 8, 31))
        )

    def test_last_term_in_the_first_term_is_last_sessions(self) -> None:
        self.assertEqual(
            self._resolve("last_term", d(2026, 5, 1)), (d(2025, 10, 1), d(2026, 3, 20))
        )

    def test_this_term_and_this_session(self) -> None:
        on = d(2026, 9, 10)
        self.assertEqual(self._resolve("this_term", on), (d(2026, 9, 10), d(2027, 3, 31)))
        self.assertEqual(self._resolve("this_session", on), (d(2026, 4, 1), d(2027, 3, 31)))

    def test_a_break_between_terms_has_no_term(self) -> None:
        with self.assertRaises(NoMatchingTerm):
            self._resolve("this_term", d(2026, 9, 1))

    def test_rls_and_the_tenant_filter_together_hide_another_schools_terms(self) -> None:
        other = TenantFactory()
        for name in ("this_term", "last_term", "this_session"):
            with (
                self.subTest(name),
                tenant_context(other.id),
                self.assertRaises(NoMatchingTerm),
            ):
                resolve_period({"name": name}, on=d(2026, 10, 1), tenant=other)
