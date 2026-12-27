"""§13's six HR reports: one builder per kind, each `(filters, scoped staff, user) -> rows`.

`build_rows(kind, filters=..., user=..., permission=...)` is the one entry point. The inline
`GET /hr-reports/{kind}`, the export job and AI-HRL-03's summary all call it, so none can
show more than another: **record scope is applied here**, by narrowing the staff members a
report may cover (`scoped_staff`) under the key the request was admitted on, before any kind
reads a row.

Rows are flat dicts with uniform keys per kind (`core.exports.tabular` takes its columns from
the first row). Read-only over attendance's leave and register tables (ADR-0013); exceptions
come through `attendance.services.staff_exceptions`, never `attendance.reports`.
"""

from __future__ import annotations

import dataclasses
import datetime
import uuid
from collections import defaultdict
from collections.abc import Callable
from decimal import Decimal
from typing import TYPE_CHECKING, Any

from django.db.models import Count
from django.http import Http404

from apps.attendance.models import DayPart, LeaveBalance, LeaveRequest, LeaveStatus, RequesterType
from apps.attendance.services import staff_exceptions
from apps.hr_leave.leave_balances.services import available_days
from apps.hr_leave.leave_requests.eligibility import alive_approvals, subject_of
from apps.hr_leave.lop.services import MAX_LOP_RANGE_DAYS, lop_summary
from apps.hr_leave.staff_history.services import readable_staff, timeline_for
from apps.school_organization import calendar
from apps.staff_management.models import Staff
from apps.staff_management.services import STAFF_SCOPE
from core.exports.tabular import PDF_ROW_LIMIT
from core.rbac.models import User
from core.rbac.permissions import RbacUser, scope_queryset
from core.tenancy.dates import zone_for

if TYPE_CHECKING:
    from django.db.models import QuerySet

    from core.rbac.permissions import AnyOf

LEAVE_BALANCE = "leave-balance"
LEAVE_REGISTER = "leave-register"
ABSENCE_CALENDAR = "absence-calendar"
ATTENDANCE_EXCEPTIONS = "attendance-exceptions"
LOP = "lop"
STAFF_HISTORY = "staff-history"
KINDS = (LEAVE_BALANCE, LEAVE_REGISTER, ABSENCE_CALENDAR, ATTENDANCE_EXCEPTIONS, LOP, STAFF_HISTORY)

TITLES = {
    LEAVE_BALANCE: "Leave balances",
    LEAVE_REGISTER: "Leave register",
    ABSENCE_CALENDAR: "Absence calendar",
    ATTENDANCE_EXCEPTIONS: "Attendance exceptions",
    LOP: "Loss of pay",
    STAFF_HISTORY: "Staff history",
}

DAILY = "daily"
WEEKLY = "weekly"
CALENDAR_VIEWS = (DAILY, WEEKLY)

# A leave year: the widest range one report reads. LOP keeps its own payroll-sized cap.
MAX_REPORT_RANGE_DAYS = 366
RANGE_LIMITS = {LOP: MAX_LOP_RANGE_DAYS}

# Over this many rows the inline report answers 202 and builds the file instead: the PDF
# export's ceiling, so a report shown inline can always be exported in any format.
SYNCHRONOUS_ROW_LIMIT = PDF_ROW_LIMIT

Row = dict[str, Any]


@dataclasses.dataclass(frozen=True)
class ReportFilters:
    """§13's filters. `staff_id` is the staff-history subject; `view` the calendar's grouping."""

    start_date: datetime.date | None = None
    end_date: datetime.date | None = None
    campus_id: uuid.UUID | None = None
    department_id: uuid.UUID | None = None
    designation_id: uuid.UUID | None = None
    leave_type_id: uuid.UUID | None = None
    staff_id: uuid.UUID | None = None
    view: str = DAILY

    def as_payload(self) -> dict[str, str | None]:
        """JSON for a job's payload: every value as text."""
        return {
            key: value.isoformat() if isinstance(value, datetime.date) else _text(value)
            for key, value in dataclasses.asdict(self).items()
        }

    @classmethod
    def from_payload(cls, payload: dict[str, str | None]) -> ReportFilters:
        def date(key: str) -> datetime.date | None:
            value = payload.get(key)
            return datetime.date.fromisoformat(value) if value else None

        def ident(key: str) -> uuid.UUID | None:
            value = payload.get(key)
            return uuid.UUID(value) if value else None

        return cls(
            start_date=date("start_date"),
            end_date=date("end_date"),
            campus_id=ident("campus_id"),
            department_id=ident("department_id"),
            designation_id=ident("designation_id"),
            leave_type_id=ident("leave_type_id"),
            staff_id=ident("staff_id"),
            view=payload.get("view") or DAILY,
        )


def _text(value: object) -> str | None:
    return None if value is None else str(value)


def build_rows(
    kind: str,
    *,
    filters: ReportFilters,
    user: RbacUser,
    permission: str | AnyOf,
    also: str | AnyOf | None = None,
    limit: int | None = None,
) -> list[Row]:
    """One report's rows, covering only the staff `user` reaches under `permission`.

    `permission` is the declaration the request was admitted on: the view key inline, the
    export key (or the view key, for an inline report over the row ceiling) in a job. `also`
    narrows further, to the staff reached under a second key as well: the AI summary passes
    the view key and its own `hr.report.summarize` (ADR-0031 decision 3). `limit` returns at
    most that many rows; the inline read asks for one past its ceiling, so deciding to queue
    a file does not build the whole report first.
    """
    if kind not in BUILDERS:
        raise ValueError(f"Unknown HR report kind {kind!r}")
    staff = scoped_staff(filters=filters, user=user, permission=permission, also=also)
    return BUILDERS[kind](filters=filters, staff=staff, user=user, limit=limit)


def scoped_staff(
    *,
    filters: ReportFilters,
    user: RbacUser,
    permission: str | AnyOf,
    also: str | AnyOf | None = None,
) -> QuerySet[Staff]:
    """The staff members a report may cover: the role scope for `permission` (and `also`),
    then the filters.

    Scoped on the staff record itself (its campus, `own` as the linked user, `assigned` as
    staff-management's department-head hook), so every kind narrows the same way.
    """
    staff = scope_queryset(Staff.objects.alive(), user, permission=permission, **STAFF_SCOPE)
    if also is not None:
        staff = scope_queryset(staff, user, permission=also, **STAFF_SCOPE)
    narrowing = {
        "campus_id": filters.campus_id,
        "department_id": filters.department_id,
        "designation_id": filters.designation_id,
    }
    return staff.filter(**{field: value for field, value in narrowing.items() if value})


def report_range(filters: ReportFilters) -> tuple[datetime.date, datetime.date]:
    """The report's dates; every kind but staff-history requires them (the query serializer)."""
    if filters.start_date is None or filters.end_date is None:
        raise ValueError("This report needs start_date and end_date.")
    return filters.start_date, filters.end_date


def _staff_columns(staff: Staff) -> Row:
    """The columns every per-person row starts with. Needs `department` and `designation`."""
    return {
        "staff_id": staff.pk,
        "employee_number": staff.employee_number,
        "staff_name": staff.full_name,
        "department_name": staff.department.name if staff.department else None,
        "designation_name": staff.designation.name if staff.designation else None,
    }


_STAFF_RELATED = ("staff__department", "staff__designation")
_STAFF_ORDER = ("staff__last_name", "staff__first_name", "staff_id")


def _staff_requests(filters: ReportFilters, staff: QuerySet[Staff]) -> QuerySet[LeaveRequest]:
    """Staff leave of the covered staff overlapping the range, of the filtered type."""
    start, end = report_range(filters)
    requests = LeaveRequest.objects.alive().filter(
        requester_type=RequesterType.STAFF,
        staff__in=staff,
        start_date__lte=end,
        end_date__gte=start,
    )
    if filters.leave_type_id:
        requests = requests.filter(leave_type_id=filters.leave_type_id)
    return requests


# -- leave-balance ---------------------------------------------------------------------------


def leave_balance(
    *, filters: ReportFilters, staff: QuerySet[Staff], user: RbacUser, limit: int | None = None
) -> list[Row]:
    """Every balance whose leave year overlaps the range. `overdrawn` when used and held days
    exceed the entitlement and carry (decision 8's flag, which HR fixes with `:adjust`)."""
    start, end = report_range(filters)
    balances = (
        LeaveBalance.objects.alive()
        .filter(staff__in=staff, period_start__lte=end, period_end__gte=start)
        .select_related(*_STAFF_RELATED, "leave_type")
        .order_by(*_STAFF_ORDER, "leave_type__name", "period_start")
    )
    if filters.leave_type_id:
        balances = balances.filter(leave_type_id=filters.leave_type_id)
    rows = []
    for balance in balances[:limit]:
        available = available_days(balance)
        rows.append(
            {
                "balance_id": balance.pk,
                **_staff_columns(balance.staff),
                "leave_type_id": balance.leave_type_id,
                "leave_type_name": balance.leave_type.name,
                "period_start": balance.period_start,
                "period_end": balance.period_end,
                "entitled_days": balance.entitled_days,
                "carried_forward_days": balance.carried_forward_days,
                "adjustment_days": balance.adjustment_days,
                "used_days": balance.used_days,
                "pending_days": balance.pending_days,
                "available_days": available,
                "overdrawn": available < 0,
            }
        )
    return rows


# -- leave-register --------------------------------------------------------------------------


def leave_register(
    *, filters: ReportFilters, staff: QuerySet[Staff], user: RbacUser, limit: int | None = None
) -> list[Row]:
    """Every staff request overlapping the range, any status, with its approval steps.

    The reason is left out: it is often medical, and a register is read widely.
    """
    requests = list(
        _staff_requests(filters, staff)
        .select_related(*_STAFF_RELATED, "leave_type")
        .prefetch_related(alive_approvals())
        .order_by("start_date", *_STAFF_ORDER, "id")[:limit]
    )
    approver_ids = {
        step.approver_id
        for request in requests
        for step in request.approvals.all()
        if step.approver_id
    }
    names = {
        approver.pk: approver.get_full_name()
        for approver in User.objects.filter(pk__in=approver_ids).only(
            "id", "first_name", "last_name", "email"
        )
    }
    return [
        {
            "leave_request_id": request.pk,
            **_staff_columns(subject_of(request)),
            "leave_type_id": request.leave_type_id,
            "leave_type_name": request.leave_type.name,
            "is_paid": request.leave_type.is_paid,
            "start_date": request.start_date,
            "end_date": request.end_date,
            "day_part": request.day_part,
            "days_count": request.days_count,
            "status": request.status,
            "submitted_at": request.created_at,
            "decided_at": request.decided_at,
            "approvals": [
                {
                    "level": step.level,
                    "decision": step.decision,
                    "approver_id": step.approver_id,
                    "approver_name": names.get(step.approver_id) if step.approver_id else None,
                    "decided_at": step.decided_at,
                }
                for step in request.approvals.all()
            ],
        }
        for request in requests
    ]


# -- absence-calendar ------------------------------------------------------------------------


def _approved_leave(filters: ReportFilters, staff: QuerySet[Staff]) -> QuerySet[LeaveRequest]:
    return _staff_requests(filters, staff).filter(status=LeaveStatus.APPROVED)


def on_leave_count(*, on_date: datetime.date, user: RbacUser, permission: str | AnyOf) -> int:
    """How many people the daily absence calendar lists on `on_date`. One row per campus."""
    filters = ReportFilters(start_date=on_date, end_date=on_date)
    staff = scoped_staff(filters=filters, user=user, permission=permission)
    people = dict(
        _approved_leave(filters, staff)
        .order_by()
        .values("staff__campus_id")
        .annotate(people=Count("staff_id", distinct=True))
        .values_list("staff__campus_id", "people")
    )
    working = calendar.working_day_map((on_date, campus_id) for campus_id in people)
    return sum(count for campus_id, count in people.items() if working[(on_date, campus_id)][0])


def absence_calendar(
    *, filters: ReportFilters, staff: QuerySet[Staff], user: RbacUser, limit: int | None = None
) -> list[Row]:
    """Who is out on approved leave: one row per person per working day, or per week.

    A weekly row runs Monday to Sunday and sums the person's days out that week inside the
    range. A single-day half-day request counts 0.5, as `days_count` does, and a person's day
    never counts more than 1 when approved requests overlap. Holidays and non-working days
    are never listed (the attendance calendar, read once).
    """
    start, end = report_range(filters)
    requests = list(
        _approved_leave(filters, staff)
        .select_related(*_STAFF_RELATED, "leave_type")
        .order_by("start_date", "id")
    )
    spans = []
    for request in requests:
        first, last = max(request.start_date, start), min(request.end_date, end)
        days = [first + datetime.timedelta(days=n) for n in range((last - first).days + 1)]
        spans.append((request, subject_of(request), days))
    answers = calendar.working_day_map(
        (day, person.campus_id) for _, person, days in spans for day in days
    )

    # Days out per person per day first, so overlapping requests never exceed the day.
    out: dict[tuple[uuid.UUID, datetime.date], Decimal] = defaultdict(Decimal)
    day_types: dict[tuple[uuid.UUID, datetime.date], set[str]] = defaultdict(set)
    people: dict[uuid.UUID, Staff] = {}
    for request, person, days in spans:
        half = request.start_date == request.end_date and request.day_part != DayPart.FULL
        for day in days:
            if not answers[(day, person.campus_id)][0]:
                continue
            people[person.pk] = person
            out[(person.pk, day)] += Decimal("0.5") if half else Decimal(1)
            day_types[(person.pk, day)].add(request.leave_type.name)

    buckets: dict[tuple[datetime.date, uuid.UUID], Row] = {}
    leave_types: dict[tuple[datetime.date, uuid.UUID], set[str]] = defaultdict(set)
    for (person_id, day), days_out in out.items():
        date_from, date_to = _bucket(day, filters.view)
        key = (date_from, person_id)
        row = buckets.setdefault(
            key,
            {
                "date_from": date_from,
                "date_to": date_to,
                **_staff_columns(people[person_id]),
                "days_out": Decimal(0),
                "leave_types": "",
            },
        )
        row["days_out"] += min(days_out, Decimal(1))
        leave_types[key] |= day_types[(person_id, day)]
    for key, row in buckets.items():
        row["leave_types"] = ", ".join(sorted(leave_types[key]))
    return sorted(
        buckets.values(),
        key=lambda row: (row["date_from"], row["staff_name"], row["employee_number"]),
    )[:limit]


def _bucket(day: datetime.date, view: str) -> tuple[datetime.date, datetime.date]:
    """The day itself, or the Monday-to-Sunday week holding it."""
    if view == WEEKLY:
        monday = day - datetime.timedelta(days=day.weekday())
        return monday, monday + datetime.timedelta(days=6)
    return day, day


# -- attendance-exceptions -------------------------------------------------------------------


def attendance_exceptions(
    *, filters: ReportFilters, staff: QuerySet[Staff], user: RbacUser, limit: int | None = None
) -> list[Row]:
    """Late arrivals, early departures and uninformed absences, from the staff register."""
    start, end = report_range(filters)
    found = staff_exceptions(staff=staff, start=start, end=end)[:limit]
    people = {
        member.pk: member
        for member in Staff.objects.alive()
        .filter(pk__in={row.staff_id for row in found})
        .select_related("department", "designation")
    }
    return [
        {
            "date": row.date,
            **_staff_columns(people[row.staff_id]),
            "exception": row.exception,
            "minutes": row.minutes,
            "check_in_time": row.check_in_time,
            "check_out_time": row.check_out_time,
        }
        for row in found
    ]


# -- lop -------------------------------------------------------------------------------------


def lop(
    *, filters: ReportFilters, staff: QuerySet[Staff], user: RbacUser, limit: int | None = None
) -> list[Row]:
    """`GET /lop-summary`'s rows over the covered staff (one service, so the two agree)."""
    start, end = report_range(filters)
    requests = LeaveRequest.objects.alive().filter(staff__in=staff)
    if filters.leave_type_id:
        requests = requests.filter(leave_type_id=filters.leave_type_id)
    rows = lop_summary(start_date=start, end_date=end, requests=requests)
    return [dataclasses.asdict(row) for row in rows[:limit]]


# -- staff-history ---------------------------------------------------------------------------


def history_subject(*, staff: QuerySet[Staff], user: RbacUser, staff_id: uuid.UUID | None) -> Staff:
    """The staff-history subject, or 404: inside the report's scope, and readable as
    `GET /staff/{id}/history` requires (`readable_staff`). The inline read and the export
    request both resolve it here, so neither answers for a person the other would not."""
    member = readable_staff(staff, user).filter(pk=staff_id).first() if staff_id else None
    if member is None:
        raise Http404("No staff member found.")
    return member


def staff_history(
    *, filters: ReportFilters, staff: QuerySet[Staff], user: RbacUser, limit: int | None = None
) -> list[Row]:
    """One person's timeline, as `GET /staff/{id}/history` serves it, optionally dated.

    What it hides from a reader, this hides too (`timeline_for`).
    """
    member = history_subject(staff=staff, user=user, staff_id=filters.staff_id)
    zone = zone_for(member.tenant_id)
    events = timeline_for(user, member, zone=zone)
    start, end = filters.start_date, filters.end_date
    if start is not None and end is not None:
        events = [event for event in events if start <= event["date"] <= end]
    return [
        {"date": event["date"], "event": event["kind"], "detail": event["detail"]}
        for event in events[:limit]
    ]


BUILDERS: dict[str, Callable[..., list[Row]]] = {
    LEAVE_BALANCE: leave_balance,
    LEAVE_REGISTER: leave_register,
    ABSENCE_CALENDAR: absence_calendar,
    ATTENDANCE_EXCEPTIONS: attendance_exceptions,
    LOP: lop,
    STAFF_HISTORY: staff_history,
}


# -- export ----------------------------------------------------------------------------------


def tabular_rows(rows: list[Row]) -> list[Row]:
    """Rows a spreadsheet cell can hold: a list or a nested dict becomes one line of text."""
    return [{key: _flat(value) for key, value in row.items()} for row in rows]


def _flat(value: object) -> object:
    if isinstance(value, list):
        return "; ".join(str(_flat(item)) for item in value)
    if isinstance(value, dict):
        return ", ".join(
            f"{key}={_flat(item)}" for key, item in value.items() if item not in (None, "")
        )
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, datetime.datetime):
        return value.isoformat()
    return value
