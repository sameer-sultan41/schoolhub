"""AI-HRL-02: the department coverage warning on a pending staff leave request (ADR-0044).

Deterministic, no model call. Advisory only: the request detail shows it to whoever may decide
or manage the request, and no approval path reads it. The high-absence-day forecast is
deferred (deferred-work.md).

For each working day of the request, the subject's department is counted: its staff on that
day (joined, not exited) and those away if this request is approved (the subject plus
everyone with approved leave that day). The day with the lowest share present is reported,
and it is below threshold when that share is under `hr_settings().coverage_min_ratio`.
"""

from __future__ import annotations

import datetime
import uuid
from dataclasses import dataclass

from apps.attendance.models import LeaveRequest, LeaveStatus, RequesterType
from apps.hr_leave.leave_requests.eligibility import subject_of
from apps.hr_leave.settings.services import hr_settings
from apps.school_organization import calendar
from apps.staff_management.models import EXITED_EMPLOYMENT_STATUSES, Staff


@dataclass(frozen=True)
class CoverageRisk:
    department_id: uuid.UUID
    day: datetime.date
    staff_total: int
    away_if_approved: int
    ratio: float
    below_threshold: bool


def _dates(start: datetime.date, end: datetime.date) -> list[datetime.date]:
    return [start + datetime.timedelta(days=n) for n in range((end - start).days + 1)]


def risk(*, request: LeaveRequest) -> CoverageRisk | None:
    """The request's worst day for its department; None when it is not pending, the subject
    has no department, or no day of it is a working day. Four queries."""
    staff = subject_of(request)
    if request.status != LeaveStatus.PENDING or staff.department_id is None:
        return None
    answers = calendar.working_day_map(
        (day, staff.campus_id) for day in _dates(request.start_date, request.end_date)
    )
    days = [day for (day, _), (working, _) in answers.items() if working]
    if not days:
        return None

    members = list(
        Staff.objects.alive()
        .filter(department_id=staff.department_id)
        .exclude(employment_status__in=EXITED_EMPLOYMENT_STATUSES)
        .values_list("pk", "joining_date", "exit_date")
    )
    others_away = list(
        LeaveRequest.objects.alive()
        .filter(
            requester_type=RequesterType.STAFF,
            status=LeaveStatus.APPROVED,
            staff__department_id=staff.department_id,
            start_date__lte=request.end_date,
            end_date__gte=request.start_date,
        )
        .exclude(pk=request.pk)
        .values_list("staff_id", "start_date", "end_date")
    )

    worst: CoverageRisk | None = None
    threshold = hr_settings().coverage_min_ratio
    for day in sorted(days):
        present = {staff.pk} | {
            pk for pk, joined, left in members if joined <= day and (left is None or left >= day)
        }
        on_leave = {pk for pk, start, end in others_away if start <= day <= end}
        away = {staff.pk} | (on_leave & present)
        share = (len(present) - len(away)) / len(present)
        if worst is None or share < worst.ratio:
            worst = CoverageRisk(
                department_id=staff.department_id,
                day=day,
                staff_total=len(present),
                away_if_approved=len(away),
                ratio=share,
                below_threshold=share < threshold,
            )
    return worst
