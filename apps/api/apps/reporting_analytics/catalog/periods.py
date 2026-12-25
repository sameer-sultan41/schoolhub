"""Named periods ("last month", "this term") turned into dates.

``on`` is the date a period is read from: the school's today for a run, the due date for a
scheduled report.
"""

from __future__ import annotations

import datetime
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from rest_framework import status

from apps.school_organization.services import last_term_before, session_on, term_on
from core.api.exceptions import CodedAPIException

if TYPE_CHECKING:
    from apps.school_organization.models import AcademicSession, Term
    from core.tenancy.models import Tenant

type DateRange = tuple[datetime.date, datetime.date]

CUSTOM = "custom"
AS_OF_NAMES = ("today", "yesterday", CUSTOM)
PERIOD_NAMES = (
    "today",
    "yesterday",
    "last_7_days",
    "last_30_days",
    "this_month",
    "last_month",
    "this_term",
    "last_term",
    "this_session",
    CUSTOM,
)

PREVIOUS_PERIOD = "previous_period"
PREVIOUS_YEAR = "previous_year"
COMPARISONS = (PREVIOUS_PERIOD, PREVIOUS_YEAR)

_DAY = datetime.timedelta(days=1)
# Months and terms differ in length, so the one before is found by name, not by counting days.
_NAMED_BEFORE = {
    "this_month": "last_month",
    "last_month": "last_month",
    "this_term": "last_term",
    "last_term": "last_term",
}


class NoMatchingTerm(CodedAPIException):
    status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
    default_detail = "The school calendar has no term or session for this period."
    default_code = "no_matching_term"


def _last_month(on: datetime.date) -> DateRange:
    end = on.replace(day=1) - _DAY
    return end.replace(day=1), end


def _calendar_row(name: str, on: datetime.date, tenant: Tenant) -> DateRange:
    row: Term | AcademicSession | None
    if name == "this_term":
        row = term_on(on, tenant_id=tenant.pk)
    elif name == "last_term":
        row = last_term_before(on, tenant_id=tenant.pk)
    else:
        row = session_on(on, tenant_id=tenant.pk)
    if row is None:
        raise NoMatchingTerm()
    return row.start_date, row.end_date


def resolve_period(period: Mapping[str, Any], *, on: datetime.date, tenant: Tenant) -> DateRange:
    """The first and last day of a period `engine.parse_config` accepted.

    A fixed ``date`` is a period of that one day. Raises `NoMatchingTerm` when the school's
    calendar has no such term or session.
    """
    name = period["name"]
    if name == CUSTOM:
        fixed = period.get("date")
        return (fixed, fixed) if fixed else (period["start_date"], period["end_date"])
    if name == "today":
        return on, on
    if name == "yesterday":
        return on - _DAY, on - _DAY
    if name == "last_7_days":
        return on - 6 * _DAY, on
    if name == "last_30_days":
        return on - 29 * _DAY, on
    if name == "this_month":
        # The 1st of next month: 32 days after the 1st is always inside it.
        following = (on.replace(day=1) + 32 * _DAY).replace(day=1)
        return on.replace(day=1), following - _DAY
    if name == "last_month":
        return _last_month(on)
    return _calendar_row(name, on, tenant)


def _year_before(day: datetime.date) -> datetime.date:
    try:
        return day.replace(year=day.year - 1)
    except ValueError:
        if day.year == datetime.MINYEAR:
            raise
        return day.replace(year=day.year - 1, day=28)  # 29 February


def compared_range(
    compare: str, name: str, start: datetime.date, end: datetime.date, *, tenant: Tenant
) -> DateRange:
    """The dates to compare ``start`` to ``end`` with.

    ``previous_period`` is the month or term before for a period named after one, and otherwise
    the same number of days ending the day before. Raises ValueError or OverflowError when those
    dates fall before year 1.
    """
    if compare == PREVIOUS_YEAR:
        # Through the day after the end, so a whole February stays a whole February.
        return _year_before(start), _year_before(end + _DAY) - _DAY
    if name in _NAMED_BEFORE:
        return resolve_period({"name": _NAMED_BEFORE[name]}, on=start, tenant=tenant)
    return start - (end - start) - _DAY, start - _DAY
