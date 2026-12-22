"""The staff leave lock serialises two submissions for one person (decision 7).

`TransactionTestCase`, as in `apps/website_cms/pages/tests/test_concurrency.py`: one submission
holds its transaction open on this connection while a second, on another thread and its own
connection, submits overlapping dates of a different leave type. The two touch different
balance rows, so only the staff lock makes the second wait. Without it the second neither
waits nor sees the first's uncommitted request, and both requests are stored.
"""

from __future__ import annotations

import time
from concurrent.futures import Future, ThreadPoolExecutor
from decimal import Decimal

from django.db import connection, connections
from django.test import TransactionTestCase
from django.utils import timezone

from apps.attendance.models import DayPart, LeaveRequest
from apps.attendance.tests.factories import open_all_week
from apps.attendance.tests.test_leave import next_monday
from apps.hr_leave.leave_requests.services import submit_staff_leave
from apps.hr_leave.leave_requests.tests.base import JOINED, mid_year_start_month
from apps.hr_leave.tests.factories import (
    CampusFactory,
    LeavePolicyFactory,
    LeaveTypeFactory,
    StaffFactory,
    TenantFactory,
    UserFactory,
    configure_hr,
)
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_atomic

LOCK_WAIT_SECONDS = 10
LOCK_POLL_SECONDS = 0.05


class SubmissionLockTests(TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        start_month = mid_year_start_month(timezone.localdate())
        with tenant_atomic(self.tenant.id):
            configure_hr(self.tenant, leave_year={"basis": "fiscal", "start_month": start_month})
            open_all_week(self.tenant)
            self.staff = StaffFactory(
                tenant=self.tenant,
                campus=CampusFactory(tenant=self.tenant),
                user_id=self.user.pk,
                joining_date=JOINED,
            )
            self.casual = LeaveTypeFactory(tenant=self.tenant)
            self.sick = LeaveTypeFactory(tenant=self.tenant)
            for leave_type in (self.casual, self.sick):
                LeavePolicyFactory(
                    tenant=self.tenant, leave_type=leave_type, annual_quota_days=Decimal("12.0")
                )

    def submit(self, leave_type) -> LeaveRequest:
        start = next_monday()
        return submit_staff_leave(
            staff=self.staff,
            leave_type=leave_type,
            start_date=start,
            end_date=start,
            day_part=DayPart.FULL,
            reason="Family.",
            attachment_file=None,
            requesting_user=self.user,
            on_behalf=False,
            today=self.tenant.local_date(),
        )

    def wait_until_blocked(self, contending: Future) -> None:
        """Poll `pg_locks` until some backend waits on a lock, i.e. the contender is blocked."""
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while time.monotonic() < deadline:
            with connection.cursor() as cursor:
                cursor.execute("SELECT count(*) FROM pg_locks WHERE NOT granted")
                (waiting,) = cursor.fetchone()
            if waiting:
                return
            self.assertFalse(contending.done(), "the contender returned without waiting")
            time.sleep(LOCK_POLL_SECONDS)
        self.fail("the contending submission never waited on the staff lock")

    def test_concurrent_submissions_serialise(self) -> None:
        def contender() -> type[Exception] | None:
            try:
                with tenant_atomic(self.tenant.id):
                    self.submit(self.sick)
                return None
            except DomainRuleViolation:
                return DomainRuleViolation
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                self.submit(self.casual)
                contending = pool.submit(contender)
                self.wait_until_blocked(contending)
            outcome = contending.result(timeout=LOCK_WAIT_SECONDS)

        self.assertIs(outcome, DomainRuleViolation)
        with tenant_atomic(self.tenant.id):
            stored = list(LeaveRequest.objects.values_list("leave_type_id", flat=True))
        self.assertEqual(stored, [self.casual.pk])
