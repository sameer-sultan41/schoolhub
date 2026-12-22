"""The leave year (hr-leave.md §7, decision 5).

A balance and a request each live inside one leave year, and every year-bound rule asks this
module for it. The basis is the school's choice (`tenant_settings.hr.leave_year`):

- ``session``: the `AcademicSession` containing the date. A date in a gap between sessions is
  refused, because a balance cannot be opened against a year that does not exist yet.
- ``fiscal``: twelve months from day 1 of the start month.

Both functions read the tenant bound on the connection (`tenant_context`), like every
tenant-scoped query.
"""

from __future__ import annotations

import datetime
import uuid
from typing import NamedTuple
from zoneinfo import ZoneInfo

from apps.hr_leave.settings.services import BASIS_FISCAL, hr_settings
from apps.school_organization.models import AcademicSession
from core.api.exceptions import DomainRuleViolation
from core.tenancy.models import Tenant


class LeaveYear(NamedTuple):
    start: datetime.date
    end: datetime.date


def school_today(tenant_id: uuid.UUID) -> datetime.date:
    """Today in the school's own timezone; `timezone.localdate()` is the UTC date here."""
    return Tenant.objects.only("timezone").get(pk=tenant_id).local_date()


def school_zone(tenant_id: uuid.UUID) -> ZoneInfo:
    """The school's timezone, to read a stored timestamp as a date there."""
    return ZoneInfo(Tenant.objects.only("timezone").get(pk=tenant_id).timezone)


def leave_year_for(day: datetime.date) -> LeaveYear:
    """The leave year containing ``day``; raises `DomainRuleViolation` when none covers it."""
    config = hr_settings()
    if config.leave_year_basis == BASIS_FISCAL:
        return _fiscal_year_containing(day, config.leave_year_start_month)
    session = _session_containing(day)
    if session is None:
        raise DomainRuleViolation(
            {
                "start_date": f"No leave year covers {day.isoformat()}; "
                "ask HR to set up the academic session."
            }
        )
    return LeaveYear(session.start_date, session.end_date)


def next_leave_year(year: LeaveYear) -> LeaveYear | None:
    """The leave year after ``year``; None when it does not exist yet.

    Fiscal years are contiguous. Sessions may leave a gap (a summer break), so the next
    year is the earliest session starting after ``year`` ends; None until HR creates it.
    """
    config = hr_settings()
    if config.leave_year_basis == BASIS_FISCAL:
        following = year.end + datetime.timedelta(days=1)
        return _fiscal_year_containing(following, config.leave_year_start_month)
    session = (
        AcademicSession.objects.alive()
        .filter(start_date__gt=year.end)
        .order_by("start_date")
        .first()
    )
    return None if session is None else LeaveYear(session.start_date, session.end_date)


def _fiscal_year_containing(day: datetime.date, start_month: int) -> LeaveYear:
    start_year = day.year if day.month >= start_month else day.year - 1
    start = datetime.date(start_year, start_month, 1)
    end = datetime.date(start_year + 1, start_month, 1) - datetime.timedelta(days=1)
    return LeaveYear(start, end)


def _session_containing(day: datetime.date) -> AcademicSession | None:
    """The session whose dates contain ``day``; the current one wins where two overlap."""
    return (
        AcademicSession.objects.alive()
        .filter(start_date__lte=day, end_date__gte=day)
        .order_by("-is_current", "start_date")
        .first()
    )
