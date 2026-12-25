"""Shared setup for the `/staff-leave-requests` tests.

The leave year is fiscal and starts about six months before today, so a request a week or a
month out never crosses a year end, whatever day CI runs. Every day is a working day
(`open_all_week`), so a request's `days_count` is its calendar length. The requester is
`self.user`, linked to `self.staff`, holding only the two keys every staff role has;
`self.approver` holds the approve key at `all` (any step), and `self.hr` holds `hr_staff`'s
default keys (`keys_for_role`, L44).
"""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.utils import timezone

from apps.attendance.models import LeaveBalance, LeaveRequest
from apps.attendance.tests.factories import open_all_week
from apps.attendance.tests.test_leave import next_monday
from apps.hr_leave.leave_year import LeaveYear, leave_year_for
from apps.hr_leave.tests.base import HrAPITestCase
from apps.hr_leave.tests.factories import (
    LeavePolicyFactory,
    LeaveTypeFactory,
    StaffFactory,
    UserFactory,
    authenticate,
    configure_hr,
    grant,
)
from core.rbac.models import RecordScope
from core.rbac.registry import registry
from core.tenancy.context import tenant_context

URL = "/api/v1/staff-leave-requests"
CREATE = "hr.leave-request.create"
VIEW = "hr.leave-request.view"
UPDATE = "hr.leave-request.update"
APPROVE = "hr.leave-request.approve"
MANAGE = "hr.leave-request.manage"
JOINED = datetime.date(2020, 1, 1)
# The colon-actions whose body carries the step `level` the user saw.
LEVELED_ACTIONS = frozenset({"approve", "reject", "decide-as-admin", "reassign"})


def mid_year_start_month(today: datetime.date) -> int:
    """The fiscal start month that puts ``today`` about six months into its leave year."""
    return (today.month - 7) % 12 + 1


class StaffLeaveAPITestCase(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        start_month = mid_year_start_month(timezone.localdate())
        configure_hr(self.tenant, leave_year={"basis": "fiscal", "start_month": start_month})
        open_all_week(self.tenant)
        with tenant_context(self.tenant.id):
            self.staff.user_id = self.user.pk
            self.staff.joining_date = JOINED
            self.staff.save(update_fields=["user_id", "joining_date", "updated_at"])
            self.leave_type = LeaveTypeFactory(tenant=self.tenant, name="Casual Leave")
            self.policy = LeavePolicyFactory(
                tenant=self.tenant, leave_type=self.leave_type, annual_quota_days=Decimal("12.0")
            )
            self.year = leave_year_for(timezone.localdate())
        self.allow(CREATE, UPDATE)
        self.approver = self.make_user(APPROVE, CREATE)
        self.hr = self.make_user(*registry.keys_for_role("hr_staff"))

    # -- people -------------------------------------------------------------------------

    def make_user(self, *keys: str, scope: str = RecordScope.ALL, scope_ref=None):
        user = UserFactory(tenant=self.tenant)
        if keys:
            grant(user, *keys, scope=scope, scope_ref=scope_ref)
        return user

    def make_staff(self, user=None, **fields):
        fields.setdefault("campus", self.campus)
        fields.setdefault("joining_date", JOINED)
        with tenant_context(self.tenant.id):
            return StaffFactory(
                tenant=self.tenant, user_id=user.pk if user is not None else None, **fields
            )

    def as_user(self, user) -> None:
        authenticate(self.client, user)

    # -- requests -----------------------------------------------------------------------

    def body(self, *, start: datetime.date | None = None, days: int = 3, **extra) -> dict:
        start = start or next_monday()
        return {
            "leave_type_id": str(self.leave_type.pk),
            "start_date": start.isoformat(),
            "end_date": (start + datetime.timedelta(days=days - 1)).isoformat(),
            "reason": "Family wedding.",
            **extra,
        }

    def submit(self, user=None, **kwargs):
        self.as_user(user or self.user)
        return self.client.post(URL, self.body(**kwargs), format="json")

    def submitted(self, user=None, **kwargs) -> LeaveRequest:
        response = self.submit(user, **kwargs)
        self.assertEqual(response.status_code, 201, response.json())
        return self.reload(response.json()["data"]["id"])

    def reload(self, pk) -> LeaveRequest:
        with tenant_context(self.tenant.id):
            return LeaveRequest.objects.select_related("staff").get(pk=pk)

    def act(self, user, request: LeaveRequest, action: str, body: dict | None = None):
        """POST a colon-action. A step decision sends the request's level as it is now (a
        fresh screen) unless ``body`` names its own ``level``."""
        body = dict(body or {})
        if action in LEVELED_ACTIONS:
            body.setdefault("level", self.reload(request.pk).current_approval_level)
        self.as_user(user)
        return self.client.post(f"{URL}/{request.pk}:{action}", body, format="json")

    def get(self, user, path: str = "", **params):
        self.as_user(user)
        return self.client.get(f"{URL}{path}", params)

    def steps(self, request: LeaveRequest) -> list[tuple[int, str | None, str]]:
        with tenant_context(self.tenant.id):
            return list(
                request.approvals.alive()
                .order_by("level")
                .values_list("level", "step_kind", "decision")
            )

    def balance(self, staff=None, year: LeaveYear | None = None) -> LeaveBalance:
        year = year or self.year
        with tenant_context(self.tenant.id):
            return LeaveBalance.objects.alive().get(
                staff=staff or self.staff, leave_type=self.leave_type, period_start=year.start
            )

    def set_chain(self, *steps: dict) -> None:
        with tenant_context(self.tenant.id):
            self.policy.approval_chain = list(steps)
            self.policy.save(update_fields=["approval_chain", "updated_at"])
