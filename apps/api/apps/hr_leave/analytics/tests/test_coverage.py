"""AI-HRL-02: the coverage warning on a staff leave request's detail (hr-leave.md §14,
decision 10). Advisory: shown to the request's deciders and HR, never read by an approval."""

from __future__ import annotations

import uuid
from decimal import Decimal
from unittest import mock

from apps.attendance.models import LeaveRequest, LeaveStatus, RequesterType
from apps.attendance.tests.test_leave import next_monday
from apps.hr_leave.leave_requests.tests.base import StaffLeaveAPITestCase
from apps.hr_leave.tests.factories import configure_hr, disable_feature, enable_feature
from apps.school_organization.tests.factories import DepartmentFactory
from core.tenancy.context import tenant_context

FLAG = "ai.hr-coverage-risk"
ANOMALIES = "/api/v1/hr-anomalies"


class CoverageRiskTests(StaffLeaveAPITestCase):
    """A department of three: the requester, a colleague already on approved leave that day,
    and one more. Approving leaves one of three present (0.33), under the 0.7 default."""

    def setUp(self) -> None:
        super().setUp()
        self.day = next_monday()
        with tenant_context(self.tenant.id):
            self.department = DepartmentFactory(tenant=self.tenant)
            self.staff.department = self.department
            self.staff.save(update_fields=["department", "updated_at"])
        away = self.make_staff(department=self.department)
        self.make_staff(department=self.department)
        with tenant_context(self.tenant.id):
            LeaveRequest.objects.create(
                tenant=self.tenant,
                requester_type=RequesterType.STAFF,
                staff=away,
                leave_type=self.leave_type,
                start_date=self.day,
                end_date=self.day,
                days_count=Decimal("1.0"),
                reason="Away.",
                submitted_by=uuid.uuid4(),
                status=LeaveStatus.APPROVED,
                current_approval_level=1,
            )
        self.request = self.submitted(start=self.day, days=1)

    def detail(self, user) -> dict:
        response = self.get(user, f"/{self.request.pk}")
        self.assertEqual(response.status_code, 200, response.json())
        return response.json()["data"]

    def test_coverage_risk_absent_when_flag_off(self) -> None:
        self.assertNotIn("coverage_risk", self.detail(self.approver))
        self.assertNotIn("coverage_risk", self.detail(self.hr))

        enable_feature(self.tenant, FLAG)

        self.assertEqual(
            self.detail(self.approver)["coverage_risk"],
            {
                "department_id": str(self.department.pk),
                "day": self.day.isoformat(),
                "staff_total": 3,
                "away_if_approved": 2,
                "ratio": 1 / 3,
                "below_threshold": True,
            },
        )
        self.assertTrue(self.detail(self.hr)["coverage_risk"]["below_threshold"])
        # The requester neither decides nor manages their own request.
        self.assertNotIn("coverage_risk", self.detail(self.user))

    def test_threshold_comes_from_hr_settings(self) -> None:
        enable_feature(self.tenant, FLAG)
        configure_hr(self.tenant, coverage_min_ratio=0.3)

        self.assertFalse(self.detail(self.approver)["coverage_risk"]["below_threshold"])

    def test_null_once_decided(self) -> None:
        enable_feature(self.tenant, FLAG)
        self.assertEqual(self.act(self.approver, self.request, "approve").status_code, 200)

        self.assertIsNone(self.detail(self.hr)["coverage_risk"])

    def test_approve_ignores_coverage_risk(self) -> None:
        """Below threshold and the flag on, approval still goes through, and no approval path
        computes the warning: it is advisory only."""
        enable_feature(self.tenant, FLAG)
        self.assertTrue(self.detail(self.approver)["coverage_risk"]["below_threshold"])

        with mock.patch(
            "apps.hr_leave.analytics.coverage.risk", side_effect=AssertionError("read")
        ) as risk:
            response = self.act(self.approver, self.request, "approve")

        self.assertEqual(response.status_code, 200, response.json())
        self.assertEqual(self.reload(self.request.pk).status, LeaveStatus.APPROVED)
        risk.assert_not_called()

    def test_never_shown_on_ones_own_request(self) -> None:
        """HR holds `.manage` over every row, but not over the warning on their own leave."""
        enable_feature(self.tenant, FLAG)
        self.make_staff(self.hr, department=self.department)
        own = self.submitted(self.hr, start=self.day, days=1)

        response = self.get(self.hr, f"/{own.pk}")

        self.assertEqual(response.status_code, 200, response.json())
        self.assertNotIn("coverage_risk", response.json()["data"])
        self.assertIn("coverage_risk", self.detail(self.approver))


class GatewayKillSwitchTests(StaffLeaveAPITestCase):
    def test_gateway_off_turns_both_detectors_off(self) -> None:
        """The detectors make no model call, but `ai.gateway` off means every AI feature off."""
        enable_feature(self.tenant, FLAG)
        enable_feature(self.tenant, "ai.hr-anomalies")
        request = self.submitted()
        self.assertIn("coverage_risk", self.get(self.approver, f"/{request.pk}").json()["data"])
        self.as_user(self.hr)
        self.assertEqual(self.client.get(ANOMALIES).status_code, 200)

        disable_feature(self.tenant, "ai.gateway")

        self.assertNotIn("coverage_risk", self.get(self.approver, f"/{request.pk}").json()["data"])
        self.as_user(self.hr)
        response = self.client.get(ANOMALIES)
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")
