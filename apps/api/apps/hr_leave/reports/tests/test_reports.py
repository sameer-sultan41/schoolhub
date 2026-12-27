"""`GET /hr-reports/{kind}`, `POST /hr-reports/{kind}:export` and the export job.

Every day is a working day (`open_all_week`), so day counts are calendar days. Leave is
written directly in its final state: the reports read it, and how it got there is PR B's
subject.
"""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal
from unittest import mock

from django.utils import timezone
from rest_framework import status

from apps.attendance.models import (
    ApprovalDecision,
    DayPart,
    LeaveApproval,
    LeaveRequest,
    LeaveStatus,
    RequesterType,
    StaffAttendance,
    StaffAttendanceStatus,
)
from apps.attendance.tests.factories import open_all_week
from apps.hr_leave.reports import builders
from apps.hr_leave.tasks import export_hr_report_task
from apps.hr_leave.tests.base import HrAPITestCase
from apps.hr_leave.tests.factories import (
    CampusFactory,
    LeaveBalanceFactory,
    LeavePolicyFactory,
    LeaveTypeFactory,
    StaffFactory,
    UserFactory,
    authenticate,
    disable_feature,
    enable_feature,
    grant,
)
from apps.school_organization.tests.factories import DepartmentFactory
from apps.staff_management.models import EmploymentStatus
from apps.staff_management.tests.factories import (
    DesignationFactory,
    FileFactory,
    StaffDocumentFactory,
    StaffQualificationFactory,
)
from core.exports import tabular
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.tests.base import assert_sent_on_commit
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

REPORT_VIEW = "hr.report.view"
REPORT_EXPORT = "hr.report.export"
STAFF_VIEW = "staff.staff.view"
HISTORY_VIEW = "hr.staff-history.view"
JANUARY = {"start_date": "2026-01-01", "end_date": "2026-01-31"}


def day(text: str) -> datetime.date:
    return datetime.date.fromisoformat(text)


def url(kind: str) -> str:
    return f"/api/v1/hr-reports/{kind}"


class HrReportTestCase(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        open_all_week(self.tenant)
        self.allow(REPORT_VIEW, REPORT_EXPORT, STAFF_VIEW, HISTORY_VIEW)
        with tenant_context(self.tenant.id):
            self.department = DepartmentFactory(tenant=self.tenant, name="Science")
            self.designation = DesignationFactory(tenant=self.tenant, name="Senior Teacher")
            self.staff.department = self.department
            self.staff.designation = self.designation
            self.staff.save(update_fields=["department", "designation"])
            self.casual = LeaveTypeFactory(tenant=self.tenant, name="Casual", is_paid=True)
            self.unpaid = LeaveTypeFactory(tenant=self.tenant, name="Unpaid", is_paid=False)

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
                leave_type=leave_type or self.casual,
                start_date=day(start),
                end_date=day(end or start),
                day_part=day_part,
                days_count=Decimal("1.0"),
                reason="A private medical reason.",
                submitted_by=uuid.uuid4(),
                status=state,
            )

    def balance(self, *, staff=None, used: str = "0", pending: str = "0", entitled: str = "12"):
        with tenant_context(self.tenant.id):
            policy = LeavePolicyFactory(tenant=self.tenant, leave_type=self.casual)
            return LeaveBalanceFactory(
                tenant=self.tenant,
                staff=staff or self.staff,
                leave_type=self.casual,
                leave_policy=policy,
                period_start=day("2025-07-01"),
                period_end=day("2026-06-30"),
                entitled_days=Decimal(entitled),
                used_days=Decimal(used),
                pending_days=Decimal(pending),
            )

    def rows(self, kind: str, **params) -> list[dict]:
        response = self.client.get(url(kind), {**JANUARY, **params})
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        body = response.json()
        # The renderer also adds `meta.request_id`; these two are the report's own.
        self.assertEqual(body["meta"]["kind"], kind)
        self.assertEqual(body["meta"]["row_count"], len(body["data"]))
        for row in body["data"]:
            self.assertEqual(row["kind"], kind)
        return body["data"]

    def staff_on_campus_b(self):
        with tenant_context(self.tenant.id):
            campus_b = CampusFactory(tenant=self.tenant)
            return campus_b, StaffFactory(tenant=self.tenant, campus=campus_b, first_name="Bilal")


class ReportShapeTests(HrReportTestCase):
    def test_leave_balance_report_shape(self) -> None:
        fine = self.balance(used="2", pending="1")
        with tenant_context(self.tenant.id):
            other = StaffFactory(tenant=self.tenant, campus=self.campus, first_name="Zara")
        over = self.balance(staff=other, used="10", pending="4")

        rows = self.rows("leave-balance")

        self.assertEqual(
            [(row["balance_id"], row["available_days"], row["overdrawn"]) for row in rows],
            [(str(fine.pk), "9.0", False), (str(over.pk), "-2.0", True)],
        )
        self.assertEqual(rows[0]["department_name"], "Science")
        self.assertEqual(rows[0]["designation_name"], "Senior Teacher")
        self.assertEqual(rows[0]["leave_type_name"], "Casual")
        self.assertEqual(rows[1]["department_name"], None)
        self.assertEqual(self.rows("leave-balance", department=str(self.department.pk)), rows[:1])

    def test_leave_balance_outside_the_range_is_not_listed(self) -> None:
        self.balance()

        self.assertEqual(
            self.rows("leave-balance", start_date="2026-07-01", end_date="2026-07-31"), []
        )

    def test_leave_register_report_shape(self) -> None:
        approver = UserFactory(tenant=self.tenant, first_name="Amina", last_name="Khan")
        decided = self.leave("2026-01-05", "2026-01-06")
        with tenant_context(self.tenant.id):
            LeaveApproval.objects.create(
                tenant=self.tenant,
                leave_request=decided,
                level=1,
                required_permission="hr.leave-request.approve",
                approver_id=approver.pk,
                decision=ApprovalDecision.APPROVED,
                decided_at=timezone.now(),
            )
            LeaveApproval.objects.create(
                tenant=self.tenant,
                leave_request=decided,
                level=2,
                required_permission="hr.leave-request.approve",
            )
        pending = self.leave("2026-01-20", state=LeaveStatus.PENDING, leave_type=self.unpaid)

        rows = self.rows("leave-register")

        self.assertEqual(
            [(row["leave_request_id"], row["status"]) for row in rows],
            [(str(decided.pk), "approved"), (str(pending.pk), "pending")],
        )
        self.assertEqual(
            [
                (step["level"], step["decision"], step["approver_name"])
                for step in rows[0]["approvals"]
            ],
            [(1, "approved", "Amina Khan"), (2, "pending", None)],
        )
        self.assertNotIn("reason", rows[0])
        unpaid_only = self.rows("leave-register", leave_type=str(self.unpaid.pk))
        self.assertEqual([row["leave_request_id"] for row in unpaid_only], [str(pending.pk)])

    def test_absence_calendar_daily_shape(self) -> None:
        self.leave("2026-01-30", "2026-02-02")
        self.leave("2026-01-10", state=LeaveStatus.PENDING)

        rows = self.rows("absence-calendar")

        self.assertEqual(
            [(row["date_from"], row["date_to"], row["days_out"]) for row in rows],
            [("2026-01-30", "2026-01-30", "1.0"), ("2026-01-31", "2026-01-31", "1.0")],
        )
        self.assertEqual(rows[0]["leave_types"], "Casual")
        self.assertEqual(rows[0]["staff_id"], str(self.staff.pk))

    def test_absence_calendar_weekly_view(self) -> None:
        # Wednesday 7 to Tuesday 13 January 2026: five days in the first week, two in the next.
        self.leave("2026-01-07", "2026-01-13")
        self.leave("2026-01-14", day_part=DayPart.FIRST_HALF, leave_type=self.unpaid)
        with tenant_context(self.tenant.id):
            other = StaffFactory(tenant=self.tenant, campus=self.campus, first_name="Zara")
        self.leave("2026-01-08", staff=other)

        rows = self.rows("absence-calendar", view="weekly")

        self.assertEqual(
            [(row["date_from"], row["date_to"], row["staff_id"], row["days_out"]) for row in rows],
            [
                ("2026-01-05", "2026-01-11", str(self.staff.pk), "5.0"),
                ("2026-01-05", "2026-01-11", str(other.pk), "1.0"),
                ("2026-01-12", "2026-01-18", str(self.staff.pk), "2.5"),
            ],
        )
        self.assertEqual(rows[2]["leave_types"], "Casual, Unpaid")
        self.assertEqual(len(self.rows("absence-calendar")), 9)

    def test_absence_calendar_overlapping_requests_count_one_day(self) -> None:
        self.leave("2026-01-05", "2026-01-06")
        self.leave("2026-01-06", leave_type=self.unpaid)

        daily = self.rows("absence-calendar")
        weekly = self.rows("absence-calendar", view="weekly")

        self.assertEqual(
            [(row["date_from"], row["days_out"], row["leave_types"]) for row in daily],
            [("2026-01-05", "1.0", "Casual"), ("2026-01-06", "1.0", "Casual, Unpaid")],
        )
        self.assertEqual([row["days_out"] for row in weekly], ["2.0"])

    def test_attendance_exceptions_report_shape(self) -> None:
        covered = self.leave("2026-01-09")

        def mark(on: str, state: str, **times) -> None:
            with tenant_context(self.tenant.id):
                StaffAttendance.objects.create(
                    tenant=self.tenant,
                    staff=self.staff,
                    attendance_date=day(on),
                    status=state,
                    marked_by=uuid.uuid4(),
                    **times,
                )

        mark("2026-01-05", StaffAttendanceStatus.LATE, late_minutes=10)
        mark("2026-01-06", StaffAttendanceStatus.PRESENT, early_departure_minutes=15)
        mark("2026-01-07", StaffAttendanceStatus.ABSENT)
        mark("2026-01-08", StaffAttendanceStatus.PRESENT)
        mark("2026-01-09", StaffAttendanceStatus.ABSENT)
        self.assertEqual(covered.status, LeaveStatus.APPROVED)

        rows = self.rows("attendance-exceptions")

        self.assertEqual(
            [(row["date"], row["exception"], row["minutes"]) for row in rows],
            [
                ("2026-01-05", "late", 10),
                ("2026-01-06", "early_departure", 15),
                ("2026-01-07", "uninformed_absence", None),
            ],
        )
        self.assertEqual(rows[0]["employee_number"], self.staff.employee_number)

    def test_lop_report_shape(self) -> None:
        unpaid = self.leave("2026-01-30", "2026-02-02", leave_type=self.unpaid)
        self.leave("2026-01-12")

        rows = self.rows("lop")

        self.assertEqual(
            [(row["staff_id"], row["unpaid_days"], row["request_ids"]) for row in rows],
            [(str(self.staff.pk), "2.0", [str(unpaid.pk)])],
        )

    def test_lop_range_is_capped_like_the_lop_summary(self) -> None:
        response = self.client.get(
            url("lop"), {"start_date": "2026-01-01", "end_date": "2026-03-31"}
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("end_date", self.field_errors(response))

    def test_staff_history_report_shape(self) -> None:
        self.leave("2026-01-05")

        response = self.client.get(url("staff-history"), {"staff": str(self.staff.pk)})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        rows = response.json()["data"]
        # Oldest first: the January leave, then joining on the factory's 1 April 2026.
        self.assertEqual([row["event"] for row in rows], ["leave_approved", "joined"])
        self.assertEqual(rows[1]["date"], self.staff.joining_date.isoformat())
        self.assertEqual(rows[1]["detail"], {"employee_number": self.staff.employee_number})
        # With a range, only the events inside it.
        self.assertEqual(
            [row["event"] for row in self.rows("staff-history", staff=str(self.staff.pk))],
            ["leave_approved"],
        )

    def test_staff_history_needs_a_staff_member(self) -> None:
        response = self.client.get(url("staff-history"))

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("staff", self.field_errors(response))


class ReportAccessTests(HrReportTestCase):
    def test_every_kind_but_history_needs_both_dates(self) -> None:
        for kind in builders.KINDS:
            if kind == builders.STAFF_HISTORY:
                continue
            with self.subTest(kind=kind):
                response = self.client.get(url(kind), {"start_date": "2026-01-01"})

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertIn("end_date", self.field_errors(response))

    def test_an_unknown_kind_is_404(self) -> None:
        self.assertEqual(self.client.get(url("payroll"), JANUARY).status_code, 404)
        self.assertEqual(
            self.client.post(f"{url('payroll')}:export", JANUARY, format="json").status_code, 404
        )

    def test_a_campus_scoped_reader_sees_only_their_campus(self) -> None:
        _, staff_b = self.staff_on_campus_b()
        self.balance()
        self.balance(staff=staff_b)
        reader = UserFactory(tenant=self.tenant)
        grant(reader, REPORT_VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, reader)

        self.assertEqual(
            [row["staff_id"] for row in self.rows("leave-balance")], [str(self.staff.pk)]
        )

    def test_without_the_view_key_403(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        grant(reader, REPORT_EXPORT)
        authenticate(self.client, reader)

        self.assertEqual(self.client.get(url("lop"), JANUARY).status_code, 403)

    def test_the_view_key_alone_cannot_export(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        grant(reader, REPORT_VIEW)
        authenticate(self.client, reader)

        response = self.client.post(f"{url('lop')}:export", JANUARY, format="json")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_both_modules_must_be_on(self) -> None:
        for flag in ("module.hr", "module.attendance"):
            with self.subTest(flag=flag):
                disable_feature(self.tenant, flag)

                response = self.client.get(url("lop"), JANUARY)

                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
                self.assertEqual(response.json()["error"]["code"], "module_disabled")
                enable_feature(self.tenant, flag)

    def test_over_the_inline_ceiling_the_read_queues_a_job_under_the_view_key(self) -> None:
        self.balance()

        with mock.patch.object(builders, "SYNCHRONOUS_ROW_LIMIT", 0):
            response = self.client.get(url("leave-balance"), JANUARY)

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED)
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])
        self.assertEqual(job.payload["scope_permission"], [REPORT_VIEW])
        self.assertEqual(job.payload["format"], "csv")

    def test_build_rows_stops_at_the_limit(self) -> None:
        for start in ("2026-01-05", "2026-01-12", "2026-01-19"):
            self.leave(start)
        filters = builders.ReportFilters(start_date=day("2026-01-01"), end_date=day("2026-01-31"))

        with tenant_context(self.tenant.id):
            capped = builders.build_rows(
                builders.LEAVE_REGISTER,
                filters=filters,
                user=self.user,
                permission=REPORT_VIEW,
                limit=2,
            )
            full = builders.build_rows(
                builders.LEAVE_REGISTER, filters=filters, user=self.user, permission=REPORT_VIEW
            )

        self.assertEqual((len(capped), len(full)), (2, 3))

    def test_inline_read_asks_for_one_row_past_the_ceiling_once(self) -> None:
        for start in ("2026-01-05", "2026-01-12", "2026-01-19"):
            self.leave(start)

        with (
            mock.patch.object(builders, "SYNCHRONOUS_ROW_LIMIT", 1),
            mock.patch.object(builders, "build_rows", wraps=builders.build_rows) as build,
        ):
            response = self.client.get(url("leave-register"), JANUARY)

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED)
        build.assert_called_once()
        self.assertEqual(build.call_args.kwargs["limit"], 2)


class StaffHistoryReportAccessTests(HrReportTestCase):
    """The staff-history report reads exactly what `GET /staff/{id}/history` would."""

    def history(self, staff) -> object:
        return self.client.get(url("staff-history"), {"staff": str(staff.pk)})

    def export_history(self, staff) -> object:
        return self.client.post(
            f"{url('staff-history')}:export", {"staff": str(staff.pk)}, format="json"
        )

    def as_reader(self, *grants) -> None:
        """A new user holding the report keys at `all`, plus `grants` of (key, scope, ref)."""
        reader = UserFactory(tenant=self.tenant)
        grant(reader, REPORT_VIEW, REPORT_EXPORT)
        for key, scope, ref in grants:
            grant(reader, key, scope=scope, scope_ref=ref)
        authenticate(self.client, reader)

    def assert_no_export_job(self) -> None:
        with tenant_context(self.tenant.id):
            self.assertFalse(
                BackgroundJob.objects.filter(job_type="hr-leave.report-export").exists()
            )

    def test_without_the_history_key_404_and_no_export(self) -> None:
        self.as_reader((STAFF_VIEW, RecordScope.ALL, None))

        self.assertEqual(self.history(self.staff).status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.export_history(self.staff).status_code, status.HTTP_404_NOT_FOUND)
        self.assert_no_export_job()

    def test_without_staff_view_404_and_no_export(self) -> None:
        self.as_reader((HISTORY_VIEW, RecordScope.ALL, None))

        self.assertEqual(self.history(self.staff).status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.export_history(self.staff).status_code, status.HTTP_404_NOT_FOUND)
        self.assert_no_export_job()

    def test_the_reason_they_left_needs_a_key_that_manages_staff(self) -> None:
        with tenant_context(self.tenant.id):
            self.staff.exit_date = timezone.localdate()
            self.staff.exit_reason = "Moved city."
            self.staff.employment_status = EmploymentStatus.RESIGNED
            self.staff.save()
        reader = ((STAFF_VIEW, RecordScope.ALL, None), (HISTORY_VIEW, RecordScope.ALL, None))
        manager = (*reader, ("staff.staff.update", RecordScope.ALL, None))
        for grants, reason in ((reader, None), (manager, "Moved city.")):
            with self.subTest(reason=reason):
                self.as_reader(*grants)
                response = self.history(self.staff)
                self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
                self.assertEqual(response.json()["data"][-1]["detail"]["reason"], reason)

    def test_staff_view_on_one_campus_hides_the_other_campus(self) -> None:
        _, staff_b = self.staff_on_campus_b()
        self.as_reader(
            (STAFF_VIEW, RecordScope.CAMPUS, self.campus.pk),
            (HISTORY_VIEW, RecordScope.ALL, None),
        )

        self.assertEqual(self.history(self.staff).status_code, status.HTTP_200_OK)
        self.assertEqual(self.history(staff_b).status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.export_history(staff_b).status_code, status.HTTP_404_NOT_FOUND)
        self.assert_no_export_job()
        self.assertEqual(self.export_history(self.staff).status_code, status.HTTP_202_ACCEPTED)

    def test_qualification_and_document_events_follow_their_own_rule(self) -> None:
        enable_feature(self.tenant, "module.staff")
        with tenant_context(self.tenant.id):
            StaffQualificationFactory(tenant=self.tenant, staff=self.staff)
            StaffDocumentFactory(
                tenant=self.tenant, staff=self.staff, file=FileFactory(tenant=self.tenant)
            )
        guarded = {"qualification_added", "document_added"}

        def kinds() -> set[str]:
            response = self.history(self.staff)
            self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
            return {row["event"] for row in response.json()["data"]}

        self.assertFalse(kinds() & guarded, "without their keys")
        self.allow("staff.qualification.view", "staff.document.view")
        self.assertFalse(kinds() & guarded, "a colleague's, under the keys all staff hold")
        self.allow("staff.qualification.verify", "staff.document.manage")
        self.assertEqual(kinds() & guarded, guarded)
        disable_feature(self.tenant, "module.staff")
        self.assertFalse(kinds() & guarded, "with module.staff off")


class ReportExportTests(HrReportTestCase):
    def export(self, kind: str, body: dict) -> list[dict]:
        """POST the export, run its job, and return the rows the file was rendered from."""
        response = self.client.post(f"{url(kind)}:export", body, format="json")
        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        job_id = response.json()["data"]["job_id"]

        written: list[dict] = []
        real_render = tabular.render

        def capture(rows, **kwargs):
            written.extend(rows)
            return real_render(rows, **kwargs)

        with mock.patch.object(tabular, "render", side_effect=capture):
            export_hr_report_task(
                tenant_id=str(self.tenant.pk), job_id=job_id, actor_id=str(self.user.pk)
            )
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=job_id)
        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        self.assertEqual(job.result["rows"], len(written))
        self.assertIn("result_file_id", job.result)
        return written

    def test_export_writes_the_file_and_finishes_the_job(self) -> None:
        approver = UserFactory(tenant=self.tenant, first_name="Amina", last_name="Khan")
        request = self.leave("2026-01-05")
        with tenant_context(self.tenant.id):
            LeaveApproval.objects.create(
                tenant=self.tenant,
                leave_request=request,
                level=1,
                required_permission="hr.leave-request.approve",
                approver_id=approver.pk,
                decision=ApprovalDecision.APPROVED,
            )

        for fmt in ("csv", "xlsx"):
            with self.subTest(fmt=fmt):
                rows = self.export("leave-register", {**JANUARY, "format": fmt})

                self.assertEqual(len(rows), 1)
                self.assertEqual(rows[0]["leave_request_id"], str(request.pk))
                # A nested list becomes one cell of text.
                self.assertEqual(
                    rows[0]["approvals"],
                    f"level=1, decision=approved, approver_id={approver.pk}, "
                    "approver_name=Amina Khan",
                )

    def test_export_cannot_exceed_requester_scope(self) -> None:
        campus_b, staff_b = self.staff_on_campus_b()
        self.balance()
        self.balance(staff=staff_b)
        requester = UserFactory(tenant=self.tenant)
        grant(requester, REPORT_EXPORT, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        # An unrelated role at `all` must not widen the export key's campus scope.
        grant(requester, REPORT_VIEW, scope=RecordScope.ALL)
        authenticate(self.client, requester)
        self.user = requester

        everyone = self.export("leave-balance", JANUARY)
        named_b = self.export("leave-balance", {**JANUARY, "campus": str(campus_b.pk)})

        self.assertEqual([row["staff_id"] for row in everyone], [str(self.staff.pk)])
        self.assertEqual(named_b, [])

    def test_the_export_is_sent_only_after_its_job_commits(self) -> None:
        assert_sent_on_commit(
            self,
            export_hr_report_task,
            lambda: self.client.post(f"{url('lop')}:export", JANUARY, format="json"),
            tenant_id=self.tenant.pk,
            actor_id=self.user.pk,
        )

    def test_a_job_without_its_scope_key_fails_closed(self) -> None:
        from core.exports.scope import MISSING_SCOPE_PERMISSION
        from core.jobs.services import create_job

        with tenant_context(self.tenant.id):
            job = create_job(
                tenant_id=self.tenant.pk,
                job_type="hr-leave.report-export",
                payload={
                    "kind": "lop",
                    "filters": builders.ReportFilters(
                        start_date=day("2026-01-01"), end_date=day("2026-01-31")
                    ).as_payload(),
                    "format": "csv",
                    "requested_by": str(self.user.pk),
                },
                actor_id=self.user.pk,
            )

        export_hr_report_task(
            tenant_id=str(self.tenant.pk), job_id=str(job.pk), actor_id=str(self.user.pk)
        )

        with tenant_context(self.tenant.id):
            job.refresh_from_db()
        self.assertEqual(job.status, JobStatus.FAILED)
        self.assertEqual(job.error, MISSING_SCOPE_PERMISSION)
