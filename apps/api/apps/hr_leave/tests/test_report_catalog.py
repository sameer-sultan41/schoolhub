"""The HR reports in the reporting catalog: the same rows as `/hr-reports/{kind}`."""

from __future__ import annotations

import datetime
import re
import uuid
from decimal import Decimal

from django.utils import timezone

from apps.attendance.models import (
    ApprovalDecision,
    LeaveAppliesTo,
    LeaveApproval,
    LeaveStatus,
    StaffAttendance,
    StaffAttendanceStatus,
)
from apps.attendance.tests.factories import configure_academic, holiday
from apps.hr_leave.reports.tests.test_reports import (
    REPORT_EXPORT,
    REPORT_VIEW,
    HrReportTestCase,
    url,
)
from apps.hr_leave.tests.factories import (
    LeaveBalanceFactory,
    LeavePolicyFactory,
    LeaveTypeFactory,
    StaffFactory,
    TenantFactory,
    UserFactory,
    disable_feature,
    enable_feature,
    grant,
)
from apps.school_organization.tests.factories import DepartmentFactory
from apps.staff_management.tests.factories import DesignationFactory
from core.rbac.models import RecordScope
from core.reports import options
from core.reports.tests.parity import CatalogParityTests, ParityCase, TileCase
from core.reports.tiles import tiles
from core.tenancy.context import tenant_context

CATALOG_URL = "/api/v1/reports"
PERIOD = {"start_date": datetime.date(2026, 1, 1), "end_date": datetime.date(2026, 1, 31)}
#: The source's report and view for the one catalog key that is not its `kind`.
WEEKLY = "hr.absence-by-week"
HR_REPORTS = [
    WEEKLY,
    "hr.absence-calendar",
    "hr.attendance-exceptions",
    "hr.leave-balance",
    "hr.leave-register",
    "hr.lop",
]


def as_text(value):
    """A cell of the module's file as its endpoint shows it."""
    if isinstance(value, Decimal):
        return f"{value:.1f}"
    if isinstance(value, str):
        return re.sub(r"approver_id=[0-9a-f-]+, ", "", value).replace("+00:00", "Z")
    return value


def steps_as_text(steps: list[dict]) -> str:
    names = ("level", "decision", "approver_name", "decided_at")
    return "; ".join(
        ", ".join(f"{name}={step[name]}" for name in names if step[name]) for step in steps
    )


class HrCatalogParityTests(CatalogParityTests, HrReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.here = self.campus
        _, self.colleague = self.staff_on_campus_b()
        self.approver = UserFactory(tenant=self.tenant, first_name="Amina", last_name="Khan")
        with tenant_context(self.tenant.id):
            sabbatical = LeaveTypeFactory(tenant=self.tenant, name="Sabbatical", is_paid=False)
        self._record(self.staff, self.unpaid)
        self._record(self.colleague, sabbatical)
        self.leave("2026-01-20", staff=self.staff, leave_type=self.casual)
        self.today = self.tenant.local_date().isoformat()
        for staff in (self.staff, self.colleague):
            self.leave(self.today, staff=staff)

    def tile_cases(self) -> list[TileCase]:
        return [TileCase("hr.on-leave-today", lambda rows, totals: {"staff_on_leave": len(rows)})]

    def _on_leave_today(self) -> int:
        reader, _ = self._reader(ParityCase("hr.absence-calendar"), REPORT_VIEW)
        return self._figures(reader, tiles.get("hr.on-leave-today"))["staff_on_leave"]

    def test_on_leave_today_counts_approved_leave_only(self) -> None:
        with tenant_context(self.tenant.id):
            waiting = StaffFactory(tenant=self.tenant, campus=self.campus)
        self.leave(self.today, staff=waiting, state=LeaveStatus.PENDING)

        self.assertEqual(self._on_leave_today(), 2)

    def test_nobody_is_on_leave_where_the_campus_is_closed(self) -> None:
        closed = holiday(self.today, "Founders Day", campus_id=self.colleague.campus_id)
        configure_academic(self.tenant, holidays=[closed])

        self.assertEqual(self._on_leave_today(), 1)

    def _record(self, staff, leave_type) -> None:
        """One row or more in every report, about ``staff``."""
        request = self.leave("2026-01-05", "2026-01-06", staff=staff, leave_type=leave_type)
        with tenant_context(self.tenant.id):
            decided = {
                "approver_id": self.approver.pk,
                "decision": ApprovalDecision.APPROVED,
                "decided_at": timezone.now(),
            }
            for level, step in ((1, decided), (2, {})):
                LeaveApproval.objects.create(
                    tenant=self.tenant,
                    leave_request=request,
                    level=level,
                    required_permission="hr.leave-request.approve",
                    **step,
                )
            LeaveBalanceFactory(
                tenant=self.tenant,
                staff=staff,
                leave_type=leave_type,
                leave_policy=LeavePolicyFactory(tenant=self.tenant, leave_type=leave_type),
                period_start=datetime.date(2025, 7, 1),
                period_end=datetime.date(2026, 6, 30),
            )
            StaffAttendance.objects.create(
                tenant=self.tenant,
                staff=staff,
                attendance_date=datetime.date(2026, 1, 8),
                status=StaffAttendanceStatus.LATE,
                late_minutes=10,
                check_in_time=datetime.time(8, 10),
                marked_by=uuid.uuid4(),
            )

    def add_rows(self) -> None:
        with tenant_context(self.tenant.id):
            staff = StaffFactory(
                tenant=self.tenant,
                campus=self.campus,
                department=self.department,
                designation=self.designation,
            )
        self._record(staff, self.unpaid)

    def parity_cases(self) -> list[ParityCase]:
        staff = {
            "campus": self.campus.pk,
            "department": self.department.pk,
            "designation": self.designation.pk,
        }
        leave = {**staff, "leave_type": self.unpaid.pk}
        ids = frozenset({"kind", "staff_id"})
        return [
            ParityCase("hr.leave-balance", PERIOD, leave, ids | {"balance_id", "leave_type_id"}),
            ParityCase(
                "hr.leave-register", PERIOD, leave, ids | {"leave_request_id", "leave_type_id"}
            ),
            ParityCase("hr.absence-calendar", PERIOD, leave, ids),
            ParityCase(WEEKLY, PERIOD, leave, ids),
            ParityCase("hr.attendance-exceptions", PERIOD, staff, ids),
            ParityCase("hr.lop", PERIOD, leave, ids | {"request_ids"}),
        ]

    def _query(self, case: ParityCase) -> tuple[str, dict[str, str]]:
        """The source's report and its filters."""
        filters = {name: str(value) for name, value in case.filters.items()}
        if case.key == WEEKLY:
            return "absence-calendar", {**filters, "view": "weekly"}
        return case.key.removeprefix("hr."), filters

    def source_rows(self, client, case):
        kind, filters = self._query(case)
        response = client.get(url(kind), filters)
        self.assertEqual(response.status_code, 200, response.content)
        rows = response.json()["data"]
        for row in rows:
            if "approvals" in row:
                row["approvals"] = steps_as_text(row["approvals"])
        return rows

    def request_source_export(self, client, case):
        kind, filters = self._query(case)
        return client.post(f"{url(kind)}:export", filters, format="json")

    def as_wire_rows(self, case, rows):
        return [{name: as_text(value) for name, value in row.items()} for row in rows]

    def test_own_scope_is_oneself_and_assigned_scope_is_ones_direct_reports(self) -> None:
        self.add_rows()  # about someone who is neither
        own, manager = UserFactory(tenant=self.tenant), UserFactory(tenant=self.tenant)
        grant(own, REPORT_VIEW, scope=RecordScope.OWN)
        grant(manager, REPORT_VIEW, scope=RecordScope.ASSIGNED)
        with tenant_context(self.tenant.id):
            self.staff.user_id = own.pk
            self.staff.save(update_fields=["user_id"])
            self.colleague.reports_to = StaffFactory(
                tenant=self.tenant, campus=self.campus, user_id=manager.pk
            )
            self.colleague.save(update_fields=["reports_to"])

        for reader, seen in ((own, self.staff), (manager, self.colleague)):
            for case in self.parity_cases():
                with self.subTest(case.key, seen=seen.first_name):
                    numbers = {row["employee_number"] for row in self._build(reader, case)}

                    self.assertEqual(numbers, {seen.employee_number})


class HrCatalogRunTests(HrReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.reports")
        self.allow("reports.report.run")

    def listed(self) -> list[str]:
        response = self.client.get(CATALOG_URL)
        self.assertEqual(response.status_code, 200, response.content)
        return [report["key"] for report in response.json()["data"]]

    def run_lop(self, start: str, end: str):
        period = {"name": "custom", "start_date": start, "end_date": end}
        return self.client.post(f"{CATALOG_URL}/hr.lop:run", {"period": period}, format="json")

    def test_hr_reports_hidden_when_attendance_is_off(self) -> None:
        self.assertEqual(self.listed(), HR_REPORTS)

        for flag in ("module.attendance", "module.hr"):
            with self.subTest(flag=flag):
                disable_feature(self.tenant, flag)

                self.assertEqual(self.listed(), [])
                refused = self.run_lop("2026-01-01", "2026-01-31")
                self.assertEqual(refused.status_code, 403)
                self.assertEqual(refused.json()["error"]["code"], "module_disabled")
                enable_feature(self.tenant, flag)

    def test_loss_of_pay_covers_at_most_62_days(self) -> None:
        self.leave("2026-01-05", "2026-01-06", leave_type=self.unpaid)

        longest = self.run_lop("2026-01-01", "2026-03-03")
        self.assertEqual(longest.status_code, 200, longest.content)
        self.assertEqual(
            longest.json()["data"]["rows"],
            [
                {
                    "employee_number": self.staff.employee_number,
                    "full_name": self.staff.full_name,
                    "unpaid_days": "2.0",
                }
            ],
        )

        refused = self.run_lop("2026-01-01", "2026-03-04")
        self.assertEqual(refused.status_code, 422)
        self.assertEqual(self.field_errors(refused), {"period"})


class HrFilterOptionTests(HrReportTestCase):
    def labels(self, name: str, user) -> list[str]:
        with tenant_context(self.tenant.id):
            found = options.search(name, user=user, permission=REPORT_VIEW, limit=10)
        return [option.label for option in found]

    def reader(self, scope: str, ref=None):
        user = UserFactory(tenant=self.tenant)
        grant(user, REPORT_VIEW, scope=scope, scope_ref=ref)
        return user

    def test_a_campus_reader_chooses_from_their_departments_and_the_shared_ones(self) -> None:
        campus_b, _ = self.staff_on_campus_b()
        with tenant_context(self.tenant.id):
            DepartmentFactory(tenant=self.tenant, name="Arts", campus=self.campus)
            DepartmentFactory(tenant=self.tenant, name="Sports", campus=campus_b)
            DepartmentFactory(tenant=self.tenant, name="Closed", deleted_at=timezone.now())
        reader = self.reader(RecordScope.CAMPUS, self.campus.pk)

        self.assertEqual(self.labels("department", self.user), ["Arts", "Science", "Sports"])
        self.assertEqual(self.labels("department", reader), ["Arts", "Science"])

    def test_a_campus_reader_chooses_from_every_designation(self) -> None:
        with tenant_context(self.tenant.id):
            DesignationFactory(tenant=self.tenant, name="Clerk")
            DesignationFactory(tenant=self.tenant, name="Retired", deleted_at=timezone.now())
        reader = self.reader(RecordScope.CAMPUS, self.campus.pk)

        self.assertEqual(self.labels("designation", reader), ["Clerk", "Senior Teacher"])

    def test_every_reader_chooses_from_the_leave_types_staff_can_take(self) -> None:
        with tenant_context(self.tenant.id):
            for name, applies_to in (
                ("Sick", LeaveAppliesTo.BOTH),
                ("School trip", LeaveAppliesTo.STUDENT),
            ):
                LeaveTypeFactory(tenant=self.tenant, name=name, applies_to=applies_to)
            LeaveTypeFactory(tenant=self.tenant, name="Old", deleted_at=timezone.now())

        for scope in (RecordScope.ALL, RecordScope.OWN):
            with self.subTest(scope=scope):
                self.assertEqual(
                    self.labels("staff-leave-type", self.reader(scope)),
                    ["Casual", "Sick", "Unpaid"],
                )

    def test_nobody_chooses_without_the_reports_key(self) -> None:
        nobody = UserFactory(tenant=self.tenant)
        grant(nobody, REPORT_EXPORT)

        for name in ("department", "designation", "staff-leave-type"):
            with self.subTest(name):
                self.assertEqual(self.labels(name, nobody), [])

    def test_another_schools_records_are_not_choices(self) -> None:
        other = TenantFactory()
        with tenant_context(other.pk):
            theirs = {
                "department": DepartmentFactory(tenant=other),
                "designation": DesignationFactory(tenant=other),
                "staff-leave-type": LeaveTypeFactory(tenant=other),
            }
        ours = {
            "department": self.department,
            "designation": self.designation,
            "staff-leave-type": self.casual,
        }

        for name, row in ours.items():
            with self.subTest(name), tenant_context(self.tenant.id):
                found = [
                    options.resolve(name, user=self.user, permission=REPORT_VIEW, id=pk)
                    for pk in (row.pk, theirs[name].pk)
                ]

                self.assertEqual([option and option.label for option in found], [row.name, None])
