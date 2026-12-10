"""The loss-of-pay summary: approved unpaid leave days per staff member in a date range.

Payroll input (hr-leave.md §7.3, plan decision 9). Read-only over attendance's leave tables.
Days come from `attendance.services.leave_days_inside`, the same calendar and half-day rule
that set `days_count`, so a request crossing the range edge counts only its days inside.
"""

from __future__ import annotations

import datetime
import uuid
from dataclasses import dataclass, field
from decimal import Decimal
from typing import TYPE_CHECKING

from apps.attendance.models import LeaveRequest, LeaveStatus, RequesterType
from apps.attendance.services import LeaveSpan, leave_days_inside
from apps.hr_leave.leave_requests.eligibility import subject_of

if TYPE_CHECKING:
    from django.db.models import QuerySet

# Two 31-day months: a payroll period that straddles a month end fits, a longer range does not.
MAX_LOP_RANGE_DAYS = 62


@dataclass
class LopRow:
    staff_id: uuid.UUID
    employee_number: str
    full_name: str
    unpaid_days: Decimal = Decimal(0)
    request_ids: list[uuid.UUID] = field(default_factory=list)


def lop_summary(
    *,
    start_date: datetime.date,
    end_date: datetime.date,
    campus_id: uuid.UUID | None = None,
    requests: QuerySet[LeaveRequest] | None = None,
) -> list[LopRow]:
    """One row per staff member with approved unpaid leave from `start_date` to `end_date`.

    `requests` is the caller's scoped queryset (the view narrows it by `hr.report.view`);
    without it every request of the bound tenant counts. Rows are ordered by name.
    """
    base = requests if requests is not None else LeaveRequest.objects.alive()
    unpaid = base.filter(
        requester_type=RequesterType.STAFF,
        status=LeaveStatus.APPROVED,
        leave_type__is_paid=False,
        start_date__lte=end_date,
        end_date__gte=start_date,
    ).select_related("staff")
    if campus_id is not None:
        unpaid = unpaid.filter(staff__campus_id=campus_id)
    found = list(unpaid.order_by("staff_id", "start_date", "id"))

    spans = [
        LeaveSpan(row.start_date, row.end_date, row.day_part, subject_of(row).campus_id)
        for row in found
    ]
    rows: dict[uuid.UUID, LopRow] = {}
    for request, days in zip(
        found, leave_days_inside(spans, start=start_date, end=end_date), strict=True
    ):
        if not days:
            continue
        staff = subject_of(request)
        row = rows.setdefault(
            staff.pk,
            LopRow(
                staff_id=staff.pk,
                employee_number=staff.employee_number,
                full_name=staff.full_name,
            ),
        )
        row.unpaid_days += days
        row.request_ids.append(request.pk)
    return sorted(rows.values(), key=lambda row: (row.full_name, row.employee_number))
