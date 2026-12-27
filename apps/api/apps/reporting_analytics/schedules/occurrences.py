"""When a schedule runs next.

Times are wall-clock times in the school's timezone, turned into UTC one date at a time, so a
07:30 schedule stays at 07:30 when the clocks change.
"""

from __future__ import annotations

import calendar
import datetime
from collections.abc import Iterator
from typing import TYPE_CHECKING
from zoneinfo import ZoneInfo

from apps.reporting_analytics.models import ReportSchedule, ReportScheduleRun, ScheduleFrequency
from apps.school_organization.services import term_ends_from

if TYPE_CHECKING:
    from core.tenancy.models import Tenant

_DAY = datetime.timedelta(days=1)


def local_date(due: datetime.datetime, zone: ZoneInfo) -> datetime.date:
    return due.astimezone(zone).date()


def _dates(schedule: ReportSchedule, start: datetime.date) -> Iterator[datetime.date]:
    """The schedule's dates from ``start`` on. Endless, except for `term_end`."""
    if schedule.frequency == ScheduleFrequency.TERM_END:
        yield from term_ends_from(start, tenant_id=schedule.tenant_id)
        return
    if schedule.frequency == ScheduleFrequency.MONTHLY:
        first = start.replace(day=1)
        while True:
            last = calendar.monthrange(first.year, first.month)[1]
            day = first.replace(day=min(schedule.run_at["day"], last))
            if day >= start:
                yield day
            first += last * _DAY
    step = _DAY
    if schedule.frequency == ScheduleFrequency.WEEKLY:
        start += (schedule.run_at["weekday"] - start.weekday()) % 7 * _DAY
        step = 7 * _DAY
    while True:
        yield start
        start += step


def next_occurrence(
    schedule: ReportSchedule, *, after: datetime.datetime, zone: ZoneInfo
) -> datetime.datetime | None:
    """The first due time later than ``after``, in UTC.

    None when a term-end schedule has no later term. It only reads: the school's terms.
    """
    time = datetime.time.fromisoformat(schedule.run_at["time"])
    # From the day before: a time the clocks skip just before midnight falls on the next date.
    for day in _dates(schedule, local_date(after, zone) - _DAY):
        # fold=0 moves a skipped time forward by what was skipped, and takes the first of two.
        due = datetime.datetime.combine(day, time, tzinfo=zone).astimezone(datetime.UTC)
        if due > after:
            return due
    return None


def next_free_occurrence(
    schedule: ReportSchedule, *, after: datetime.datetime, zone: ZoneInfo
) -> datetime.datetime | None:
    """`next_occurrence` on a local date that has no run yet: one delivery a day at most."""
    runs = ReportScheduleRun.objects.alive().filter(
        schedule_id=schedule.pk, local_date__gte=local_date(after, zone)
    )
    used = set(runs.values_list("local_date", flat=True))
    due = next_occurrence(schedule, after=after, zone=zone)
    while due is not None and local_date(due, zone) in used:
        due = next_occurrence(schedule, after=due, zone=zone)
    return due


def set_next_run(schedule: ReportSchedule, *, tenant: Tenant, now: datetime.datetime) -> None:
    """Work out ``next_run_at`` in the school's timezone of today. The caller saves both fields."""
    schedule.timezone = tenant.timezone
    schedule.next_run_at = next_free_occurrence(schedule, after=now, zone=tenant.zone)
