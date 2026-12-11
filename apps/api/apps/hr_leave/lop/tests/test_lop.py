"""`GET /lop-summary`: approved unpaid leave days per staff member, inside the range only.

Every day is a working day (`open_all_week`), so a request's in-range share is its calendar
days inside the range. Requests are written directly as approved: the summary reads them,
and how they were approved is PR B's subject.
"""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal

from rest_framework import status

from apps.attendance.models import DayPart, LeaveRequest, LeaveStatus, RequesterType
from apps.attendance.tests.factories import open_all_week
from apps.hr_leave.lop.services import MAX_LOP_RANGE_DAYS
from apps.hr_leave.tests.base import HrAPITestCase
from apps.hr_leave.tests.factories import (
    CampusFactory,
    LeaveTypeFactory,
    StaffFactory,
    UserFactory,
    authenticate,
    disable_feature,
    enable_feature,
    grant,
)
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

URL = "/api/v1/lop-summary"
REPORT_VIEW = "hr.report.view"
JANUARY = {"start_date": "2026-01-01", "end_date": "2026-01-31"}


def day(text: str) -> datetime.date:
    return datetime.date.fromisoformat(text)


class LopSummaryTests(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        open_all_week(self.tenant)
        self.allow(REPORT_VIEW)
        with tenant_context(self.tenant.id):
            self.unpaid = LeaveTypeFactory(
                tenant=self.tenant, name="Leave without pay", is_paid=False
            )
            self.paid = LeaveTypeFactory(tenant=self.tenant, name="Casual", is_paid=True)

    def leave(
        self,
        start: str,
        end: str | None = None,
        *,
        staff=None,
        leave_type=None,
        day_part: str = DayPart.FULL,
        state: str = LeaveStatus.APPROVED,
    ) -> LeaveRequest:
        with tenant_context(self.tenant.id):
            return LeaveRequest.objects.create(
                tenant=self.tenant,
                requester_type=RequesterType.STAFF,
                staff=staff or self.staff,
                leave_type=leave_type or self.unpaid,
                start_date=day(start),
                end_date=day(end or start),
                day_part=day_part,
                days_count=Decimal("1.0"),
                reason="Unpaid.",
                submitted_by=uuid.uuid4(),
                status=state,
            )

    def rows(self, **params) -> list[dict]:
        response = self.client.get(URL, {**JANUARY, **params})
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        return response.json()["data"]

    def test_lop_counts_only_days_in_range(self) -> None:
        crossing = self.leave("2026-01-30", "2026-02-02")
        with tenant_context(self.tenant.id):
            other = StaffFactory(tenant=self.tenant, campus=self.campus, first_name="Zara")
        half = self.leave("2026-01-15", staff=other, day_part=DayPart.FIRST_HALF)

        rows = self.rows()

        self.assertEqual(
            [(row["staff_id"], row["unpaid_days"], row["request_ids"]) for row in rows],
            [
                (str(self.staff.pk), "2.0", [str(crossing.pk)]),
                (str(other.pk), "0.5", [str(half.pk)]),
            ],
        )
        february = self.rows(start_date="2026-02-01", end_date="2026-02-28")
        self.assertEqual([row["unpaid_days"] for row in february], ["2.0"])

    def test_a_request_outside_the_range_is_not_listed(self) -> None:
        self.leave("2025-12-20", "2025-12-31")
        self.leave("2026-02-01")

        self.assertEqual(self.rows(), [])

    def test_lop_excludes_paid_types(self) -> None:
        self.leave("2026-01-05", leave_type=self.paid)
        for state in (LeaveStatus.PENDING, LeaveStatus.REJECTED, LeaveStatus.CANCELLED):
            self.leave("2026-01-06", state=state)
        self.assertEqual(self.rows(), [])

        counted = self.leave("2026-01-07")

        rows = self.rows()
        self.assertEqual([row["request_ids"] for row in rows], [[str(counted.pk)]])
        self.assertEqual(rows[0]["unpaid_days"], "1.0")

    def test_lop_campus_filter(self) -> None:
        with tenant_context(self.tenant.id):
            campus_b = CampusFactory(tenant=self.tenant)
            staff_b = StaffFactory(tenant=self.tenant, campus=campus_b)
        self.leave("2026-01-05")
        self.leave("2026-01-05", staff=staff_b)

        self.assertEqual(
            [row["staff_id"] for row in self.rows(campus=str(campus_b.pk))], [str(staff_b.pk)]
        )
        self.assertEqual(len(self.rows()), 2)

    def test_a_campus_scoped_reader_sees_only_their_campus(self) -> None:
        with tenant_context(self.tenant.id):
            campus_b = CampusFactory(tenant=self.tenant)
            staff_b = StaffFactory(tenant=self.tenant, campus=campus_b)
        self.leave("2026-01-05")
        self.leave("2026-01-05", staff=staff_b)
        reader = UserFactory(tenant=self.tenant)
        grant(reader, REPORT_VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, reader)

        self.assertEqual([row["staff_id"] for row in self.rows()], [str(self.staff.pk)])
        self.assertEqual(self.rows(campus=str(campus_b.pk)), [])

    def test_lop_bad_range_400(self) -> None:
        for params, field in (
            ({"start_date": "2026-01-31", "end_date": "2026-01-01"}, "end_date"),
            ({"end_date": "2026-01-31"}, "start_date"),
            ({"start_date": "2026-01-01", "end_date": "not-a-date"}, "end_date"),
        ):
            with self.subTest(params=params):
                response = self.client.get(URL, params)

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertIn(field, self.field_errors(response))

    def test_lop_range_over_max_days_400(self) -> None:
        start = day("2026-01-01")
        longest = start + datetime.timedelta(days=MAX_LOP_RANGE_DAYS - 1)
        params = {"start_date": start.isoformat(), "end_date": longest.isoformat()}

        self.assertEqual(self.client.get(URL, params).status_code, status.HTTP_200_OK)
        too_long = {**params, "end_date": (longest + datetime.timedelta(days=1)).isoformat()}
        response = self.client.get(URL, too_long)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("end_date", self.field_errors(response))

    def test_without_the_report_key_403(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        grant(reader, "hr.leave-request.create")
        authenticate(self.client, reader)

        self.assertEqual(self.client.get(URL, JANUARY).status_code, status.HTTP_403_FORBIDDEN)

    def test_both_modules_must_be_on(self) -> None:
        for flag in ("module.hr", "module.attendance"):
            with self.subTest(flag=flag):
                disable_feature(self.tenant, flag)

                response = self.client.get(URL, JANUARY)

                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
                self.assertEqual(response.json()["error"]["code"], "module_disabled")
                enable_feature(self.tenant, flag)
