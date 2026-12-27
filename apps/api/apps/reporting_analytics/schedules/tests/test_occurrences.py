"""When a schedule is due, in zones whose clocks change."""

from __future__ import annotations

import datetime
from zoneinfo import ZoneInfo

from django.test import SimpleTestCase

from apps.reporting_analytics.models import ReportSchedule
from apps.reporting_analytics.schedules.occurrences import next_occurrence, set_next_run
from apps.reporting_analytics.schedules.tests.base import ScheduleTestCase
from apps.school_organization.tests.factories import AcademicSessionFactory, TermFactory
from core.tenancy.context import tenant_context
from core.tenancy.models import Tenant
from core.tenancy.tests.clock import KARACHI, school_clock

# Clocks go from 02:00 to 03:00 on 29 March 2026, and from 03:00 back to 02:00 on 25 October.
BERLIN = ZoneInfo("Europe/Berlin")
# Clocks go from 23:00 on 28 March 2026 straight to midnight.
NUUK = ZoneInfo("America/Nuuk")
UTC = ZoneInfo("UTC")


def _utc(*parts: int) -> datetime.datetime:
    return datetime.datetime(*parts, tzinfo=datetime.UTC)


def _dues(
    after: datetime.datetime, zone: ZoneInfo, count: int = 2, **fields
) -> list[datetime.datetime | None]:
    schedule = ReportSchedule(**fields)
    found: list[datetime.datetime | None] = []
    for _ in range(count):
        due = next_occurrence(schedule, after=after, zone=zone)
        found.append(due)
        if due is None:
            break
        after = due
    return found


class OccurrenceTests(SimpleTestCase):
    def test_daily_time_survives_dst_change(self) -> None:
        dues = _dues(_utc(2026, 3, 28), BERLIN, frequency="daily", run_at={"time": "07:30"})
        self.assertEqual(dues, [_utc(2026, 3, 28, 6, 30), _utc(2026, 3, 29, 5, 30)])

    def test_skipped_0230_moves_forward(self) -> None:
        dues = _dues(_utc(2026, 3, 28, 12), BERLIN, frequency="daily", run_at={"time": "02:30"})
        # 03:30 summer time, then 02:30 again.
        self.assertEqual(dues, [_utc(2026, 3, 29, 1, 30), _utc(2026, 3, 30, 0, 30)])

    def test_repeated_0230_runs_once(self) -> None:
        dues = _dues(_utc(2026, 10, 24, 12), BERLIN, frequency="daily", run_at={"time": "02:30"})
        # The first 02:30 (summer time), not the second at 01:30 UTC.
        self.assertEqual(dues, [_utc(2026, 10, 25, 0, 30), _utc(2026, 10, 26, 1, 30)])

    def test_a_time_skipped_before_midnight_is_found_after_it(self) -> None:
        ten_past_midnight = datetime.datetime(2026, 3, 29, 0, 10, tzinfo=NUUK)
        (due,) = _dues(ten_past_midnight, NUUK, 1, frequency="daily", run_at={"time": "23:30"})
        self.assertEqual(due, datetime.datetime(2026, 3, 29, 0, 30, tzinfo=NUUK))

    def test_day_31_uses_last_day_of_short_month(self) -> None:
        run_at = {"time": "07:00", "day": 31}
        dues = _dues(_utc(2026, 1, 31, 7), UTC, 3, frequency="monthly", run_at=run_at)
        self.assertEqual(dues, [_utc(2026, 2, 28, 7), _utc(2026, 3, 31, 7), _utc(2026, 4, 30, 7)])

    def test_weekly_uses_the_schools_weekday(self) -> None:
        # Monday 02:00 in Karachi is Sunday 21:00 in UTC.
        run_at = {"time": "02:00", "weekday": 0}
        dues = _dues(_utc(2026, 9, 1), KARACHI, frequency="weekly", run_at=run_at)
        self.assertEqual(dues, [_utc(2026, 9, 6, 21), _utc(2026, 9, 13, 21)])

    def test_a_due_time_is_later_than_the_moment_asked_from(self) -> None:
        at_seven = _utc(2026, 9, 1, 7)
        (due,) = _dues(at_seven, UTC, 1, frequency="daily", run_at={"time": "07:00"})
        self.assertEqual(due, _utc(2026, 9, 2, 7))


class NextRunTests(ScheduleTestCase):
    def _add_terms(self, *ends: datetime.date) -> None:
        with tenant_context(self.tenant.id):
            session = AcademicSessionFactory(tenant=self.tenant)
            for end in ends:
                TermFactory(
                    tenant=self.tenant,
                    academic_session=session,
                    start_date=end - datetime.timedelta(days=60),
                    end_date=end,
                )

    def test_term_end_without_future_term_waits(self) -> None:
        self._add_terms(datetime.date(2026, 6, 30), datetime.date(2026, 9, 30))
        with school_clock(self.tenant, datetime.datetime(2026, 7, 10, 12, 0)):
            schedule = self.schedule(frequency="term_end")
        self.assertEqual(schedule["next_run_at"], "2026-09-30T02:00:00Z")

        with school_clock(self.tenant, datetime.datetime(2026, 10, 1, 12, 0)):
            waiting = self.schedule(frequency="term_end")
        self.assertIsNone(waiting["next_run_at"])
        self.assertTrue(waiting["is_active"])

        # A term is added later: the same call finds it.
        self._add_terms(datetime.date(2026, 12, 20))
        row = self.row(waiting)
        with tenant_context(self.tenant.id):
            set_next_run(row, tenant=self.tenant, now=_utc(2026, 10, 2))
        self.assertEqual(row.next_run_at, _utc(2026, 12, 20, 2))

    def test_time_edit_after_delivery_starts_next_day(self) -> None:
        with school_clock(self.tenant, datetime.datetime(2026, 9, 1, 6, 0)):
            delivered, not_yet = self.schedule(), self.schedule()
        self.add_run(delivered, datetime.date(2026, 9, 1))

        with school_clock(self.tenant, datetime.datetime(2026, 9, 1, 8, 0)):
            after = self.change(delivered, run_at={"time": "10:00"}).json()["data"]
            before = self.change(not_yet, run_at={"time": "10:00"}).json()["data"]

        self.assertEqual(after["next_run_at"], "2026-09-02T05:00:00Z")
        self.assertEqual(before["next_run_at"], "2026-09-01T05:00:00Z")

    def test_an_edit_of_the_people_keeps_the_next_run(self) -> None:
        with school_clock(self.tenant, datetime.datetime(2026, 9, 1, 6, 0)):
            schedule = self.schedule()
        # Due at 07:00 and not swept yet: moving it would lose today's report.
        with school_clock(self.tenant, datetime.datetime(2026, 9, 1, 7, 5)):
            colleague, _ = self.staff("reports.report.run")
            changed = self.change(schedule, recipients={"user_ids": [str(colleague.pk)]})
        self.assertEqual(changed.json()["data"]["next_run_at"], "2026-09-01T02:00:00Z")

    def test_timezone_change_moves_next_run(self) -> None:
        with school_clock(self.tenant, datetime.datetime(2026, 9, 1, 6, 0)):
            schedule = self.schedule()
        self.add_run(schedule, datetime.date(2026, 9, 1))
        Tenant.objects.filter(pk=self.tenant.pk).update(timezone="Europe/Berlin")
        self.tenant.refresh_from_db()

        row = self.row(schedule)
        self.assertEqual((row.timezone, row.next_run_at), ("Asia/Karachi", _utc(2026, 9, 1, 2)))
        with tenant_context(self.tenant.id):
            set_next_run(row, tenant=self.tenant, now=_utc(2026, 9, 1, 3))

        # 07:00 in Berlin on 1 September is still ahead, but that date has had its delivery.
        self.assertEqual((row.timezone, row.next_run_at), ("Europe/Berlin", _utc(2026, 9, 2, 5)))
