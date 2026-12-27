"""The staff history timeline: one staff member's career events, oldest first.

Read-only. Each event is `{kind, date, detail}`, `detail` typed per kind (ADR-0022). Sources:

- `joined` and `exited`: the staff row itself;
- `designation_changed`, `department_changed`: the `update` rows `core.audit` keeps for the
  staff record, which carry the serializer's `*_id` and `*_name` before and after;
- `qualification_added`, `document_added`: staff-management's rows, dated by creation;
- `leave_approved`: approved staff leave, dated by the decision;
- `attendance_month`: status counts per month for the last `ATTENDANCE_MONTHS` months.

One query per source, whatever the number of events: `timeline` makes at most five. Dates are
the school's: `zone` is its timezone, and a timestamp is read as a date there.
"""

from __future__ import annotations

import datetime
from collections import defaultdict
from typing import TYPE_CHECKING, Any
from zoneinfo import ZoneInfo

from django.db.models import Count
from django.db.models.functions import TruncMonth
from django.utils import timezone

from apps.attendance.models import (
    LeaveRequest,
    LeaveStatus,
    RequesterType,
    StaffAttendance,
    StaffAttendanceStatus,
)
from apps.staff_management.models import StaffDocument, StaffQualification
from apps.staff_management.services import (
    DOCUMENT_MANAGERS,
    DOCUMENT_VIEW,
    QUALIFICATION_MANAGERS,
    QUALIFICATION_VIEW,
    STAFF_SCOPE,
    STAFF_VIEW,
    may_read_records_of,
)
from apps.staff_management.staff.privacy import sees_sensitive_fields
from core.audit.models import AuditLog
from core.rbac.permissions import scope_queryset
from core.tenancy.features import is_feature_enabled

if TYPE_CHECKING:
    from django.db.models import QuerySet

    from apps.staff_management.models import Staff

HistoryEvent = dict[str, Any]

STAFF_FEATURE = "module.staff"
HISTORY_VIEW = "hr.staff-history.view"

ATTENDANCE_MONTHS = 12

# Audited staff fields whose change is an event: (kind, the serializer's field prefix).
_TRACKED_CHANGES = (
    ("designation_changed", "designation"),
    ("department_changed", "department"),
)

# Same-day events read in career order: joining first, leaving last.
KINDS = (
    "joined",
    "designation_changed",
    "department_changed",
    "qualification_added",
    "document_added",
    "leave_approved",
    "attendance_month",
    "exited",
)


def timeline(
    staff: Staff, *, zone: ZoneInfo, kinds: frozenset[str] = frozenset(KINDS)
) -> list[HistoryEvent]:
    """Every event of `kinds` for `staff`, oldest first. A kind left out is never queried."""
    events: list[HistoryEvent] = []
    if "joined" in kinds:
        events.append(_event("joined", staff.joining_date, employee_number=staff.employee_number))
    if kinds & {kind for kind, _ in _TRACKED_CHANGES}:
        events.extend(event for event in _changes(staff, zone) if event["kind"] in kinds)
    if "qualification_added" in kinds:
        events.extend(_qualifications(staff, zone))
    if "document_added" in kinds:
        events.extend(_documents(staff, zone))
    if "leave_approved" in kinds:
        events.extend(_leave(staff, zone))
    if "attendance_month" in kinds:
        events.extend(_attendance_months(staff, zone))
    if "exited" in kinds and staff.exit_date is not None:
        events.append(
            _event(
                "exited",
                staff.exit_date,
                reason=staff.exit_reason,
                employment_status=staff.employment_status,
            )
        )
    return sorted(events, key=lambda event: (event["date"], KINDS.index(event["kind"])))


def readable_staff(staff: QuerySet[Staff], user) -> QuerySet[Staff]:
    """`staff` narrowed to the members whose timeline `user` may read.

    Both `staff.staff.view` and `hr.staff-history.view`, each by its own role scope
    (ADR-0031 decision 3, L36). The history endpoint and the staff-history report share it.
    """
    staff = scope_queryset(staff, user, permission=STAFF_VIEW, **STAFF_SCOPE)
    return scope_queryset(staff, user, permission=HISTORY_VIEW, **STAFF_SCOPE)


def visible_kinds(user, staff: Staff) -> frozenset[str]:
    """The kinds `user` may see for `staff`: never more than staff-management would show.

    Qualification and document events need `module.staff` on and follow those records' own rule
    (`may_read_records_of`: your own, or a colleague's for a manager); with the module off,
    its endpoints answer 403 `module_disabled`.
    Call it with the staff member's tenant bound (a request, or `tenant_atomic`), since the
    flag's override is read under RLS (L139).
    """
    kinds = set(KINDS)
    staff_on = is_feature_enabled(STAFF_FEATURE, tenant_id=staff.tenant_id)
    if not staff_on or not may_read_records_of(
        user, staff, view=QUALIFICATION_VIEW, managers=QUALIFICATION_MANAGERS
    ):
        kinds.discard("qualification_added")
    if not staff_on or not may_read_records_of(
        user, staff, view=DOCUMENT_VIEW, managers=DOCUMENT_MANAGERS
    ):
        kinds.discard("document_added")
    return frozenset(kinds)


def timeline_for(user, staff: Staff, *, zone: ZoneInfo) -> list[HistoryEvent]:
    """What `user` may read of `staff`'s timeline, for the history endpoint and the report.

    The reason someone left is null unless the staff record would show it to `user` (ADR-0061).
    """
    events = timeline(staff, zone=zone, kinds=visible_kinds(user, staff))
    exits = [event for event in events if event["kind"] == "exited"]
    if exits and not sees_sensitive_fields(user, staff):
        for event in exits:
            event["detail"]["reason"] = None
    return events


def _event(kind: str, date: datetime.date, **detail) -> HistoryEvent:
    return {"kind": kind, "date": date, "detail": detail}


def _changes(staff: Staff, zone: ZoneInfo) -> list[HistoryEvent]:
    """Designation and department changes, from the staff record's audited updates."""
    rows = AuditLog.objects.filter(
        tenant_id=staff.tenant_id,
        resource_type=staff._meta.label_lower,
        resource_id=staff.pk,
        action="update",
    ).order_by("created_at", "id")
    events = []
    for row in rows.values("created_at", "actor_id", "before", "after"):
        before, after = row["before"] or {}, row["after"] or {}
        for kind, prefix in _TRACKED_CHANGES:
            old, new = before.get(f"{prefix}_id"), after.get(f"{prefix}_id")
            if old == new:
                continue
            events.append(
                _event(
                    kind,
                    timezone.localdate(row["created_at"], timezone=zone),
                    from_id=old,
                    from_name=before.get(f"{prefix}_name"),
                    to_id=new,
                    to_name=after.get(f"{prefix}_name"),
                    changed_by=row["actor_id"],
                )
            )
    return events


def _qualifications(staff: Staff, zone: ZoneInfo) -> list[HistoryEvent]:
    rows = StaffQualification.objects.alive().filter(staff_id=staff.pk).order_by("created_at")
    return [
        _event(
            "qualification_added",
            timezone.localdate(row.created_at, timezone=zone),
            qualification_id=row.pk,
            title=row.title,
            qualification_type=row.qualification_type,
            institution=row.institution,
            year_awarded=row.year_awarded,
        )
        for row in rows
    ]


def _documents(staff: Staff, zone: ZoneInfo) -> list[HistoryEvent]:
    rows = StaffDocument.objects.alive().filter(staff_id=staff.pk).order_by("created_at")
    return [
        _event(
            "document_added",
            timezone.localdate(row.created_at, timezone=zone),
            document_id=row.pk,
            title=row.title,
            document_type=row.document_type,
            expires_at=row.expires_at,
        )
        for row in rows
    ]


def _leave(staff: Staff, zone: ZoneInfo) -> list[HistoryEvent]:
    rows = (
        LeaveRequest.objects.alive()
        .filter(staff_id=staff.pk, requester_type=RequesterType.STAFF, status=LeaveStatus.APPROVED)
        .select_related("leave_type")
        .order_by("start_date")
    )
    return [
        _event(
            "leave_approved",
            timezone.localdate(row.decided_at, timezone=zone) if row.decided_at else row.start_date,
            leave_request_id=row.pk,
            leave_type_id=row.leave_type_id,
            leave_type_name=row.leave_type.name,
            start_date=row.start_date,
            end_date=row.end_date,
            days_count=row.days_count,
        )
        for row in rows
    ]


def _attendance_months(staff: Staff, zone: ZoneInfo) -> list[HistoryEvent]:
    """Status counts per month, this month and the `ATTENDANCE_MONTHS - 1` before it."""
    today = timezone.localdate(timezone=zone)
    months_back = today.year * 12 + today.month - 1 - (ATTENDANCE_MONTHS - 1)
    since = datetime.date(months_back // 12, months_back % 12 + 1, 1)
    rows = (
        StaffAttendance.objects.alive()
        .filter(staff_id=staff.pk, attendance_date__gte=since, attendance_date__lte=today)
        .annotate(month=TruncMonth("attendance_date"))
        .values("month", "status")
        .annotate(days=Count("id"))
        .order_by()
    )
    counts: dict[datetime.date, dict[str, int]] = defaultdict(
        lambda: dict.fromkeys(StaffAttendanceStatus.values, 0)
    )
    for row in rows:
        counts[row["month"]][row["status"]] = row["days"]
    return [_event("attendance_month", month, **counts[month]) for month in sorted(counts)]
