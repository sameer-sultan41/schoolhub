"""Cross-tenant isolation on every hr_leave route (ADR-0004).

`/hr-settings` has no path id: it is one row per school, resolved from the caller's tenant, so
the leak to rule out is reading or writing the *other* school's row, or naming the other
school's rows (a role, a leave type) inside one's own settings. Every route added later gets
its entry here.
"""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal

from django.utils import timezone
from rest_framework import status

from apps.attendance.models import (
    LeaveApproval,
    LeaveBalance,
    LeaveRequest,
    LeaveStatus,
    RequesterType,
    StaffAttendance,
    StaffAttendanceStatus,
)
from apps.hr_leave.tests.base import HrAPITestCase
from apps.hr_leave.tests.factories import (
    CampusFactory,
    LeaveBalanceFactory,
    LeavePolicyFactory,
    LeaveTypeFactory,
    StaffFactory,
    TenantFactory,
    configure_hr,
    enable_feature,
)
from apps.school_organization.tests.factories import DepartmentFactory
from core.jobs.tests.base import run_on_commit
from core.rbac.models import Role
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

SETTINGS = "/api/v1/hr-settings"
LEAVE_TYPES = "/api/v1/leave-types"
LEAVE_POLICIES = "/api/v1/leave-policies"
LEAVE_BALANCES = "/api/v1/leave-balances"
STAFF_LEAVE_REQUESTS = "/api/v1/staff-leave-requests"
LOP_SUMMARY = "/api/v1/lop-summary"


class HrCrossTenantTestCase(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.hr")
        enable_feature(self.other, "module.attendance")
        configure_hr(
            self.other,
            leave_year={"basis": "fiscal", "start_month": 1},
            escalation_days=9,
            coverage_min_ratio=0.2,
        )
        with tenant_context(self.other.id):
            self.other_type = LeaveTypeFactory(tenant=self.other)
            self.other_policy = LeavePolicyFactory(
                tenant=self.other, leave_type=self.other_type, name="Theirs"
            )
            self.other_department = DepartmentFactory(tenant=self.other)
        self.other_role = Role.objects.create(tenant=self.other, slug="other-role", name="Other")

    def other_hr(self) -> dict:
        with tenant_context(self.other.id):
            return dict(TenantSettings.objects.get(tenant=self.other).hr)


class HrSettingsCrossTenantTests(HrCrossTenantTestCase):
    def test_hr_settings_cross_tenant_404(self) -> None:
        """The route has no id to 404 on, so this asserts isolation: the caller reads their own
        defaults, never the other school's settings. (The name comes from the task brief.)"""
        data = self.client.get(SETTINGS).json()["data"]

        self.assertEqual(data["leave_year"], {"basis": "session", "start_month": 7})
        self.assertEqual(data["escalation_days"], 3)

    def test_a_patch_never_touches_another_schools_row(self) -> None:
        before = self.other_hr()

        response = self.client.patch(
            SETTINGS, {"escalation_days": 2, "leave_year": {"basis": "fiscal"}}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.other_hr(), before)

    def test_another_schools_role_cannot_be_named_in_a_chain(self) -> None:
        chain = [{"kind": "role", "role_id": str(self.other_role.pk)}]

        response = self.client.patch(
            SETTINGS, {"default_leave_approval_chain": chain}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.json()["error"]["code"], "validation_error")

    def test_another_schools_leave_type_cannot_be_a_sick_type(self) -> None:
        for leave_type_id in (self.other_type.pk, uuid.uuid4()):
            with self.subTest(leave_type_id=leave_type_id):
                response = self.client.patch(
                    SETTINGS,
                    {"anomaly_rules": {"sick_leave_type_ids": [str(leave_type_id)]}},
                    format="json",
                )

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)


class LeaveTypeCrossTenantTests(HrCrossTenantTestCase):
    def test_leave_types_cross_tenant_404(self) -> None:
        url = f"{LEAVE_TYPES}/{self.other_type.pk}"

        for method, body in (("get", None), ("patch", {"name": "Hijacked"}), ("delete", None)):
            with self.subTest(method=method):
                response = getattr(self.client, method)(url, body, format="json")

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.other.id):
            self.other_type.refresh_from_db()
            self.assertNotEqual(self.other_type.name, "Hijacked")
            self.assertIsNone(self.other_type.deleted_at)

    def test_the_list_holds_only_this_schools_types(self) -> None:
        with tenant_context(self.tenant.id):
            LeaveTypeFactory(tenant=self.tenant, code="MINE")

        codes = [row["code"] for row in self.client.get(LEAVE_TYPES).json()["data"]]

        self.assertEqual(codes, ["MINE"])

    def test_a_code_taken_in_another_school_is_free_here(self) -> None:
        with tenant_context(self.other.id):
            code = LeaveTypeFactory(tenant=self.other).code

        response = self.client.post(LEAVE_TYPES, {"name": "Mine", "code": code}, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())


class LeavePolicyCrossTenantTests(HrCrossTenantTestCase):
    def test_leave_policies_cross_tenant_404(self) -> None:
        url = f"{LEAVE_POLICIES}/{self.other_policy.pk}"

        for method, body in (("get", None), ("patch", {"name": "Hijacked"})):
            with self.subTest(method=method):
                response = getattr(self.client, method)(url, body, format="json")

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.other.id):
            self.other_policy.refresh_from_db()
            self.assertEqual(self.other_policy.name, "Theirs")

    def test_the_list_holds_only_this_schools_policies(self) -> None:
        self.assertEqual(self.client.get(LEAVE_POLICIES).json()["data"], [])
        self.assertEqual(
            self.client.get(LEAVE_POLICIES, {"leave_type_id": str(self.other_type.pk)}).json()[
                "data"
            ],
            [],
        )

    def test_another_schools_type_department_or_role_cannot_be_named(self) -> None:
        body = {
            "leave_type_id": str(self.other_type.pk),
            "name": "Stolen",
            "annual_quota_days": "5.0",
            "effective_from": "2026-01-01",
        }
        with tenant_context(self.tenant.id):
            mine = LeaveTypeFactory(tenant=self.tenant)
        attempts = {
            "leave_type_id": body,
            "applicability": {
                **body,
                "leave_type_id": str(mine.pk),
                "applicability": {"department_ids": [str(self.other_department.pk)]},
            },
            "approval_chain": {
                **body,
                "leave_type_id": str(mine.pk),
                "approval_chain": [{"kind": "role", "role_id": str(self.other_role.pk)}],
            },
        }
        for field, payload in attempts.items():
            with self.subTest(field=field):
                response = self.client.post(LEAVE_POLICIES, payload, format="json")

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertIn(field, self.field_errors(response))

    def test_approver_roles_never_lists_another_schools_role(self) -> None:
        response = self.client.get(f"{LEAVE_POLICIES}/approver-roles", {"page_size": 100})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertNotIn(str(self.other_role.pk), {row["id"] for row in response.json()["data"]})

    def test_a_policy_in_another_school_never_collides_with_mine(self) -> None:
        with tenant_context(self.tenant.id):
            mine = LeaveTypeFactory(tenant=self.tenant)

        response = self.client.post(
            LEAVE_POLICIES,
            {
                "leave_type_id": str(mine.pk),
                "name": "Mine",
                "annual_quota_days": "5.0",
                "effective_from": "2020-01-01",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())


class LeaveBalanceCrossTenantTests(HrCrossTenantTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.other.id):
            campus = CampusFactory(tenant=self.other)
            self.other_staff = StaffFactory(tenant=self.other, campus=campus)
            self.other_balance = LeaveBalanceFactory(
                tenant=self.other,
                staff=self.other_staff,
                leave_type=self.other_type,
                leave_policy=self.other_policy,
            )

    def test_leave_balances_cross_tenant_404(self) -> None:
        url = f"{LEAVE_BALANCES}/{self.other_balance.pk}"

        for method, path, body in (
            ("get", url, None),
            ("post", f"{url}:adjust", {"delta": "1.0", "reason": "Hijack"}),
            ("get", f"{url}/adjustments", None),
        ):
            with self.subTest(method=method, path=path):
                response = getattr(self.client, method)(path, body, format="json")

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.other.id):
            self.assertEqual(LeaveBalance.objects.get(pk=self.other_balance.pk).adjustment_days, 0)

    def test_the_list_holds_only_this_schools_balances(self) -> None:
        self.assertEqual(self.client.get(LEAVE_BALANCES).json()["data"], [])
        for query in (
            {"staff": str(self.other_staff.pk)},
            {"leave_type": str(self.other_type.pk)},
        ):
            with self.subTest(query=query):
                self.assertEqual(self.client.get(LEAVE_BALANCES, query).json()["data"], [])

    def test_year_close_cross_tenant_404(self) -> None:
        """`:year-close` has no path id to 404 on, so this asserts isolation: closing this
        school's year touches only this school, and the other school's ended balance (a
        carry owed, no next-year row) is left exactly as it was."""
        configure_hr(self.tenant, leave_year={"basis": "fiscal", "start_month": 7})
        with tenant_context(self.other.id):
            self.other_policy.carry_forward_max_days = Decimal("5.0")
            self.other_policy.save(update_fields=["carry_forward_max_days", "updated_at"])
            ended = LeaveBalanceFactory(
                tenant=self.other,
                staff=self.other_staff,
                leave_type=self.other_type,
                leave_policy=self.other_policy,
                period_start=datetime.date(2025, 7, 1),
                period_end=datetime.date(2026, 6, 30),
                used_days=Decimal("4.0"),
            )

        response = run_on_commit(
            self,
            lambda: self.client.post(
                f"{LEAVE_BALANCES}:year-close", {"year_end": "2026-06-30"}, format="json"
            ),
        )

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        with tenant_context(self.other.id):
            self.assertEqual(LeaveBalance.objects.alive().count(), 2)
            self.assertEqual(
                list(
                    LeaveBalance.objects.exclude(pk=ended.pk).values_list(
                        "carried_forward_days", flat=True
                    )
                ),
                [Decimal("0.0")],
            )


class StaffLeaveRequestCrossTenantTests(HrCrossTenantTestCase):
    """Every `/staff-leave-requests` route, called by a user holding every hr key at `all`."""

    def setUp(self) -> None:
        super().setUp()
        start = timezone.localdate() + datetime.timedelta(days=30)
        with tenant_context(self.other.id):
            campus = CampusFactory(tenant=self.other)
            self.other_staff = StaffFactory(tenant=self.other, campus=campus)
            self.other_request = LeaveRequest.objects.create(
                tenant=self.other,
                requester_type=RequesterType.STAFF,
                staff=self.other_staff,
                leave_type=self.other_type,
                start_date=start,
                end_date=start,
                days_count=Decimal("1.0"),
                reason="Theirs.",
                submitted_by=uuid.uuid4(),
                current_approval_level=1,
            )
            LeaveApproval.objects.create(
                tenant=self.other,
                leave_request=self.other_request,
                level=1,
                required_permission="hr.leave-request.approve",
                step_kind="any",
            )

    def other_status(self) -> str:
        with tenant_context(self.other.id):
            return LeaveRequest.objects.get(pk=self.other_request.pk).status

    def test_staff_leave_requests_cross_tenant_404(self) -> None:
        url = f"{STAFF_LEAVE_REQUESTS}/{self.other_request.pk}"
        calls = (
            ("get", url, None),
            ("get", f"{url}/approvals", None),
            ("get", f"{url}/attachment:download", None),
            ("post", f"{url}:approve", {"level": 1}),
            ("post", f"{url}:reject", {"level": 1, "note": "No."}),
            ("post", f"{url}:cancel", {}),
            (
                "post",
                f"{url}:reassign",
                {"level": 1, "assignee_user_id": str(self.user.pk), "reason": "x"},
            ),
            ("post", f"{url}:decide-as-admin", {"level": 1, "approve": True, "note": "x"}),
            ("post", f"{url}:revoke", {"reason": "x"}),
        )
        for method, path, body in calls:
            with self.subTest(path=path):
                response = getattr(self.client, method)(path, body, format="json")

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.other_status(), LeaveStatus.PENDING)

    def test_bulk_approve_reports_another_schools_request_not_found(self) -> None:
        response = self.client.post(
            f"{STAFF_LEAVE_REQUESTS}:bulk-approve",
            {"items": [{"id": str(self.other_request.pk), "level": 1}]},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["results"][0]["outcome"], "not_found")
        self.assertEqual(self.other_status(), LeaveStatus.PENDING)

    def test_the_list_holds_only_this_schools_requests(self) -> None:
        for params in ({}, {"awaiting_me": "true"}):
            with self.subTest(params=params):
                response = self.client.get(STAFF_LEAVE_REQUESTS, params)

                self.assertEqual(response.json()["data"], [])

    def test_another_schools_staff_or_type_cannot_be_named(self) -> None:
        with tenant_context(self.tenant.id):
            mine = LeaveTypeFactory(tenant=self.tenant)
        start = (timezone.localdate() + datetime.timedelta(days=30)).isoformat()
        body = {"start_date": start, "end_date": start, "reason": "Stolen."}
        attempts = {
            "staff_id": {
                **body,
                "staff_id": str(self.other_staff.pk),
                "leave_type_id": str(mine.pk),
            },
            "leave_type_id": {
                **body,
                "staff_id": str(self.staff.pk),
                "leave_type_id": str(self.other_type.pk),
            },
        }
        for field, payload in attempts.items():
            with self.subTest(field=field):
                response = self.client.post(STAFF_LEAVE_REQUESTS, payload, format="json")

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertIn(field, self.field_errors(response))


class HrAnomaliesCrossTenantTests(HrCrossTenantTestCase):
    """`/hr-anomalies` has no id: the leak to rule out is another school's staff in the list,
    or another school's leave type counting as this school's sick type."""

    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "ai.hr-anomalies")
        enable_feature(self.other, "ai.hr-anomalies")
        configure_hr(self.other, anomaly_rules={"sick_leave_type_ids": [str(self.other_type.pk)]})
        monday = timezone.localdate() - datetime.timedelta(days=timezone.localdate().weekday())
        with tenant_context(self.other.id):
            campus = CampusFactory(tenant=self.other)
            staff = StaffFactory(tenant=self.other, campus=campus)
            for weeks in (1, 2, 3):
                day = monday - datetime.timedelta(weeks=weeks)
                LeaveRequest.objects.create(
                    tenant=self.other,
                    requester_type=RequesterType.STAFF,
                    staff=staff,
                    leave_type=self.other_type,
                    start_date=day,
                    end_date=day,
                    days_count=Decimal("1.0"),
                    reason="Theirs.",
                    submitted_by=uuid.uuid4(),
                    status=LeaveStatus.APPROVED,
                    current_approval_level=1,
                )
            # A lateness outlier too: that rule reads no leave type, so a leak of the other
            # school's register would show here whatever sick type this school names.
            department = DepartmentFactory(tenant=self.other)
            members = [
                StaffFactory(tenant=self.other, campus=campus, department=department)
                for _ in range(4)
            ]
            for member, minutes in zip(members, (60, 5, 5, 5), strict=True):
                for offset in range(1, 13):
                    StaffAttendance.objects.create(
                        tenant=self.other,
                        staff=member,
                        attendance_date=timezone.localdate() - datetime.timedelta(days=offset),
                        status=StaffAttendanceStatus.LATE,
                        late_minutes=minutes + offset % 2,
                        marked_by=uuid.uuid4(),
                    )

    def test_hr_anomalies_cross_tenant_404(self) -> None:
        """No id to 404 on. With this school's own sick type set, the rule runs, and the other
        school's flagged staff never appear; naming the other school's type switches the rule
        off rather than counting its leave."""
        with tenant_context(self.tenant.id):
            mine = LeaveTypeFactory(tenant=self.tenant)
        for sick_type, enabled in ((mine, True), (self.other_type, False)):
            with self.subTest(enabled=enabled):
                configure_hr(
                    self.tenant, anomaly_rules={"sick_leave_type_ids": [str(sick_type.pk)]}
                )

                data = self.client.get("/api/v1/hr-anomalies").json()["data"]

                self.assertEqual(data["rules"][0]["enabled"], enabled)
                self.assertEqual(data["anomalies"], [])


class LopSummaryCrossTenantTests(HrCrossTenantTestCase):
    def test_lop_summary_cross_tenant_404(self) -> None:
        """`/lop-summary` has no path id to 404 on, so this asserts isolation: another school's
        approved unpaid leave in the range, even naming its campus, is never listed."""
        with tenant_context(self.other.id):
            campus = CampusFactory(tenant=self.other)
            staff = StaffFactory(tenant=self.other, campus=campus)
            unpaid = LeaveTypeFactory(tenant=self.other, is_paid=False)
            LeaveRequest.objects.create(
                tenant=self.other,
                requester_type=RequesterType.STAFF,
                staff=staff,
                leave_type=unpaid,
                start_date=datetime.date(2026, 1, 5),
                end_date=datetime.date(2026, 1, 9),
                days_count=Decimal("5.0"),
                reason="Theirs.",
                submitted_by=uuid.uuid4(),
                status=LeaveStatus.APPROVED,
            )
        january = {"start_date": "2026-01-01", "end_date": "2026-01-31"}

        for params in (january, {**january, "campus": str(campus.pk)}):
            with self.subTest(params=params):
                response = self.client.get(LOP_SUMMARY, params)

                self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
                self.assertEqual(response.json()["data"], [])


class StaffHistoryCrossTenantTests(HrCrossTenantTestCase):
    def test_staff_history_cross_tenant_404(self) -> None:
        self.allow("staff.staff.view")
        with tenant_context(self.other.id):
            staff = StaffFactory(tenant=self.other, campus=CampusFactory(tenant=self.other))

        response = self.client.get(f"/api/v1/staff/{staff.pk}/history")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(
            self.client.get(f"/api/v1/staff/{self.staff.pk}/history").status_code,
            status.HTTP_200_OK,
        )


class HrReportsCrossTenantTests(HrCrossTenantTestCase):
    def other_school_staff(self):
        """Another school's staff member with a balance, approved leave and an uninformed
        absence in January."""
        with tenant_context(self.other.id):
            campus = CampusFactory(tenant=self.other)
            staff = StaffFactory(tenant=self.other, campus=campus)
            LeaveBalanceFactory(
                tenant=self.other,
                staff=staff,
                leave_type=self.other_type,
                leave_policy=self.other_policy,
                period_start=datetime.date(2025, 7, 1),
                period_end=datetime.date(2026, 6, 30),
            )
            LeaveRequest.objects.create(
                tenant=self.other,
                requester_type=RequesterType.STAFF,
                staff=staff,
                leave_type=self.other_type,
                start_date=datetime.date(2026, 1, 5),
                end_date=datetime.date(2026, 1, 9),
                days_count=Decimal("5.0"),
                reason="Theirs.",
                submitted_by=uuid.uuid4(),
                status=LeaveStatus.APPROVED,
            )
            StaffAttendance.objects.create(
                tenant=self.other,
                staff=staff,
                attendance_date=datetime.date(2026, 1, 12),
                status=StaffAttendanceStatus.ABSENT,
                marked_by=uuid.uuid4(),
            )
        return campus, staff

    def test_hr_reports_cross_tenant_404(self) -> None:
        """No report lists another school's rows, even naming its campus or leave type, and
        its staff member's history is a 404."""
        campus, staff = self.other_school_staff()
        january = {"start_date": "2026-01-01", "end_date": "2026-01-31"}
        kinds = (
            "leave-balance",
            "leave-register",
            "absence-calendar",
            "attendance-exceptions",
            "lop",
        )
        for kind in kinds:
            for params in (
                january,
                {**january, "campus": str(campus.pk), "leave_type": str(self.other_type.pk)},
            ):
                with self.subTest(kind=kind, params=params):
                    response = self.client.get(f"/api/v1/hr-reports/{kind}", params)

                    self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
                    self.assertEqual(response.json()["data"], [])

        self.allow("staff.staff.view")
        response = self.client.get("/api/v1/hr-reports/staff-history", {"staff": str(staff.pk)})
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_hr_report_export_cross_tenant_404(self) -> None:
        """A staff-history export naming another school's staff member is a 404 at the request,
        as the read is: no job is queued, so no file of their timeline is ever written."""
        from core.jobs.models import BackgroundJob

        _, staff = self.other_school_staff()
        self.allow("staff.staff.view")

        response = self.client.post(
            "/api/v1/hr-reports/staff-history:export", {"staff": str(staff.pk)}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.tenant.id):
            self.assertFalse(
                BackgroundJob.objects.filter(job_type="hr-leave.report-export").exists()
            )

    def test_hr_report_summary_cross_tenant_404(self) -> None:
        """A summary naming another school's campus or leave type covers none of its staff:
        the report is empty, so no prompt is sent at all."""
        from apps.hr_leave import ai
        from core.ai.providers.fake import fake_provider

        fake_provider.reset()
        self.addCleanup(fake_provider.reset)
        enable_feature(self.tenant, ai.FEATURE_FLAG)
        campus, _ = self.other_school_staff()
        january = {"start_date": "2026-01-01", "end_date": "2026-01-31"}
        for params in (
            january,
            {**january, "campus": str(campus.pk), "leave_type": str(self.other_type.pk)},
        ):
            with self.subTest(params=params):
                response = self.client.post(
                    "/api/v1/hr-reports/leave-register:summarize", params, format="json"
                )

                self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
                self.assertEqual(response.json()["data"]["facts"]["row_count"], "0")
        self.assertEqual(fake_provider.calls, [])
