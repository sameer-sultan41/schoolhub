"""The attendance leave services serving a staff subject (hr-leave PR B, Task B1).

`hr_leave` owns the `/staff-leave-requests` endpoints; these services are what it calls,
so they are tested here, through the service, with the callables it will pass in. The
last two classes prove the student path is unchanged by the staff branches.
"""

from __future__ import annotations

import datetime
from unittest import mock

from django.test import TestCase
from django.utils import timezone

from apps.attendance import services
from apps.attendance.models import (
    ApprovalDecision,
    DayPart,
    LeaveAppliesTo,
    LeaveRequest,
    LeaveStatus,
    LeaveType,
    RequesterType,
    StaffAttendance,
    StaffAttendanceSource,
    StaffAttendanceStatus,
)
from apps.attendance.tests.factories import (
    CampusFactory,
    StaffFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
    open_all_week,
)
from apps.attendance.tests.test_leave import LeaveTestCase, next_monday
from apps.attendance.tests.test_leave_api import LEAVE_REQUESTS, LeaveAPITestCase
from core.api.exceptions import DomainRuleViolation
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

STAFF_APPROVE = "hr.leave-request.approve"
COVER_TASK = "apps.attendance.tasks.propose_cover_for_absence.delay"


def no_eligibility_rule(step, request, user_id) -> None:
    """hr_leave's eligibility callable, standing in: every caller is eligible."""


class StaffLeaveTestCase(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.staff_user = UserFactory(tenant=self.tenant)
        self.approver = UserFactory(tenant=self.tenant)
        self.second_approver = UserFactory(tenant=self.tenant)
        self.hr_user = UserFactory(tenant=self.tenant)
        open_all_week(self.tenant)

        with tenant_context(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)
            self.staff = StaffFactory(
                tenant=self.tenant, campus=self.campus, user_id=self.staff_user.pk
            )
            self.leave_type = LeaveType.objects.create(
                tenant=self.tenant,
                name="Casual Leave",
                code="CL",
                applies_to=LeaveAppliesTo.STAFF,
            )

    def create(
        self, *, start=None, end=None, levels=1, day_part=DayPart.FULL, submitted_by=None
    ) -> LeaveRequest:
        start = start or next_monday()
        return services.create_leave_request(
            subject=self.staff,
            leave_type=self.leave_type,
            start_date=start,
            end_date=end or start + datetime.timedelta(days=2),
            day_part=day_part,
            reason="Family wedding.",
            attachment_file=None,
            submitted_by=(submitted_by or self.staff_user).pk,
            steps=[
                services.LeaveStepDef(
                    level=level,
                    required_permission=STAFF_APPROVE,
                    step_kind="any",
                    assignee_role_id=None,
                )
                for level in range(1, levels + 1)
            ],
        )

    def approve(self, request: LeaveRequest, approver=None, **callables) -> LeaveRequest:
        return services.decide_leave_step(
            request=request,
            approve=True,
            approver_id=(approver or self.approver).pk,
            eligibility=no_eligibility_rule,
            **callables,
        )

    def leave_rows(self):
        return StaffAttendance.objects.alive().filter(
            staff=self.staff, status=StaffAttendanceStatus.ON_LEAVE
        )

    def mark_present(self, on_date: datetime.date) -> StaffAttendance:
        return StaffAttendance.objects.create(
            tenant=self.tenant,
            staff=self.staff,
            attendance_date=on_date,
            status=StaffAttendanceStatus.PRESENT,
            marked_by=self.approver.pk,
        )


class StaffRegisterTests(StaffLeaveTestCase):
    def test_staff_approval_marks_staff_register_on_leave(self) -> None:
        with tenant_context(self.tenant.id):
            request = self.create()
            self.assertEqual(request.requester_type, RequesterType.STAFF)

            decided = self.approve(request)

            self.assertEqual(decided.status, LeaveStatus.APPROVED)
            rows = list(self.leave_rows().order_by("attendance_date"))
            self.assertEqual(
                [row.attendance_date for row in rows],
                [request.start_date + datetime.timedelta(days=n) for n in range(3)],
            )
            for row in rows:
                self.assertEqual(row.source, StaffAttendanceSource.SYSTEM)
                self.assertEqual(row.leave_request_id, request.pk)

    def test_staff_approval_does_not_overwrite_marked_day(self) -> None:
        with tenant_context(self.tenant.id):
            request = self.create()
            tuesday = request.start_date + datetime.timedelta(days=1)
            marked = self.mark_present(tuesday)

            self.approve(request)

            marked.refresh_from_db()
            self.assertEqual(marked.status, StaffAttendanceStatus.PRESENT)
            self.assertIsNone(marked.leave_request_id)
            self.assertEqual(self.leave_rows().count(), 2)
            self.assertFalse(self.leave_rows().filter(attendance_date=tuesday).exists())

    def test_staff_half_day_writes_no_row(self) -> None:
        """hr-leave decision 15: the person is in for the other half."""
        monday = next_monday()
        with tenant_context(self.tenant.id):
            request = self.create(start=monday, end=monday, day_part=DayPart.FIRST_HALF)

            decided = self.approve(request)

            self.assertEqual(decided.status, LeaveStatus.APPROVED)
            self.assertFalse(StaffAttendance.objects.alive().filter(staff=self.staff).exists())

    def test_staff_approval_queues_cover(self) -> None:
        """One cover proposal per day written, none for the day already marked."""
        with tenant_context(self.tenant.id):
            request = self.create()
            tuesday = request.start_date + datetime.timedelta(days=1)
            self.mark_present(tuesday)

            with (
                mock.patch(COVER_TASK) as queued,
                self.captureOnCommitCallbacks(execute=True),
            ):
                self.approve(request)

        proposed = sorted(call.kwargs["on_date"] for call in queued.call_args_list)
        self.assertEqual(
            proposed,
            [request.start_date.isoformat(), request.end_date.isoformat()],
        )
        staff_ids = {call.kwargs["staff_id"] for call in queued.call_args_list}
        self.assertEqual(staff_ids, {str(self.staff.pk)})

    def test_cancel_withdraws_staff_rows_only_from_request(self) -> None:
        with tenant_context(self.tenant.id):
            request = self.create()
            tuesday = request.start_date + datetime.timedelta(days=1)
            marked = self.mark_present(tuesday)
            self.approve(request)
            self.assertEqual(self.leave_rows().count(), 2)

            services.cancel_leave_request(request=request, actor_id=self.staff_user.pk)

            self.assertEqual(self.leave_rows().count(), 0)
            self.assertTrue(StaffAttendance.objects.alive().filter(pk=marked.pk).exists())

    def test_revoke_after_start_withdraws_rows(self) -> None:
        """hr-leave decision 9: revoke works after the start date, where cancel does not."""
        today = timezone.localdate()
        with tenant_context(self.tenant.id):
            request = self.create(start=today - datetime.timedelta(days=2), end=today)
            self.approve(request)
            self.assertEqual(self.leave_rows().count(), 3)
            with self.assertRaises(DomainRuleViolation):
                services.cancel_leave_request(request=request, actor_id=self.hr_user.pk)

            revoked = services.revoke_leave_request(
                request=request, actor_id=self.hr_user.pk, reason="Filed against the wrong person."
            )

            self.assertEqual(revoked.request.status, LeaveStatus.CANCELLED)
            self.assertEqual(revoked.previous_status, LeaveStatus.APPROVED)
            self.assertEqual(revoked.withdrawn_rows, 3)
            self.assertEqual(self.leave_rows().count(), 0)

        # The caller's view audits the revoke through `record_audit`; the service writes none.
        self.assertFalse(AuditLog.objects.filter(resource_id=request.pk).exists())


class StaffChainTests(StaffLeaveTestCase):
    def test_subject_cannot_approve_own_request_filed_on_behalf(self) -> None:
        """HR files for the staff member; the subject is still not their own approver."""
        with tenant_context(self.tenant.id):
            request = self.create(submitted_by=self.hr_user)

            with self.assertRaises(DomainRuleViolation):
                self.approve(request, approver=self.staff_user)

            request.refresh_from_db()
            self.assertEqual(request.status, LeaveStatus.PENDING)
            self.assertEqual(request.current_approval_level, 1)
            step = request.approvals.get(level=1)
            self.assertEqual(step.decision, ApprovalDecision.PENDING)
            self.assertIsNone(step.approver_id)
            self.assertFalse(StaffAttendance.objects.alive().filter(staff=self.staff).exists())

    def test_decide_skips_skipped_steps(self) -> None:
        with tenant_context(self.tenant.id):
            request = self.create(levels=3)
            request.approvals.filter(level=2).update(decision=ApprovalDecision.SKIPPED)

            after_first = self.approve(request)

            self.assertEqual(after_first.status, LeaveStatus.PENDING)
            self.assertEqual(after_first.current_approval_level, 3)

            decided = self.approve(after_first, approver=self.second_approver)

            self.assertEqual(decided.status, LeaveStatus.APPROVED)

    def test_on_step_current_called_on_advance(self) -> None:
        """The callable runs for each step the pointer lands on; a step it skips is passed."""
        entered: list[int] = []

        def on_step_current(step, request) -> None:
            entered.append(step.level)
            if step.level == 2:
                step.decision = ApprovalDecision.SKIPPED
                step.save(update_fields=["decision", "updated_at"])

        with tenant_context(self.tenant.id):
            request = self.create(levels=3)

            after_first = self.approve(request, on_step_current=on_step_current)

            self.assertEqual(entered, [2, 3])
            self.assertEqual(after_first.status, LeaveStatus.PENDING)
            self.assertEqual(after_first.current_approval_level, 3)
            after_first.refresh_from_db()
            self.assertEqual(after_first.current_approval_level, 3)


class StudentLeaveUnchangedTests(LeaveTestCase):
    def test_student_leave_behaviour_unchanged(self) -> None:
        """Without `eligibility` the two-level wide-scope rule still decides level 2."""
        monday = next_monday()
        narrow_approver = UserFactory(tenant=self.tenant)
        grant(narrow_approver, services.STUDENT_LEAVE_APPROVE, scope=RecordScope.ASSIGNED)

        with tenant_context(self.tenant.id):
            request = self.submit(start_date=monday, end_date=monday + datetime.timedelta(days=13))
            self.assertEqual(request.requester_type, RequesterType.STUDENT)
            self.assertEqual(
                list(request.approvals.values_list("level", "step_kind")), [(1, None), (2, None)]
            )
            after_first = services.decide_leave_step(
                request=request, approve=True, approver_id=self.approver.pk
            )
            self.assertEqual(after_first.current_approval_level, 2)

            with self.assertRaises(DomainRuleViolation):
                services.decide_leave_step(
                    request=after_first, approve=True, approver_id=narrow_approver.pk
                )

            decided = services.decide_leave_step(
                request=after_first, approve=True, approver_id=self.second_approver.pk
            )

        self.assertEqual(decided.status, LeaveStatus.APPROVED)


class StudentLeaveListTests(LeaveAPITestCase):
    def test_student_leave_lists_unchanged_by_staff_branch(self) -> None:
        """The scope hooks now admit staff rows, and `/leave-requests` still shows none."""
        self.submit_as_guardian()
        report_user = UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            report = StaffFactory(
                tenant=self.tenant,
                campus=self.campus,
                user_id=report_user.pk,
                reports_to=self.teacher,
            )
            own_leave, report_leave = (
                services.create_leave_request(
                    subject=subject,
                    leave_type=self.leave_type,
                    start_date=next_monday(),
                    end_date=next_monday(),
                    day_part=DayPart.FULL,
                    reason="Personal.",
                    attachment_file=None,
                    submitted_by=self.user.pk,
                    steps=[
                        services.LeaveStepDef(
                            level=1,
                            required_permission=STAFF_APPROVE,
                            step_kind="any",
                            assignee_role_id=None,
                        )
                    ],
                )
                for subject in (self.teacher, report)
            )
            everything = LeaveRequest.objects.alive()
            self.assertIn(
                own_leave, LeaveRequest.filter_owned_by_user(everything, self.teacher_user)
            )
            self.assertIn(
                report_leave, LeaveRequest.filter_assigned_to_user(everything, self.teacher_user)
            )

        authenticate(self.client, self.teacher_user)
        grant(self.teacher_user, "attendance.leave-request.view", scope=RecordScope.ASSIGNED)
        response = self.client.get(LEAVE_REQUESTS)

        self.assertEqual(
            [row["requester_type"] for row in response.data["data"]], [RequesterType.STUDENT]
        )
        self.assertEqual(str(response.data["data"][0]["student_id"]), str(self.students[0].pk))

        # `own` now admits the report's own staff request; the student list still hides it.
        with tenant_context(self.tenant.id):
            self.assertIn(report_leave, LeaveRequest.filter_owned_by_user(everything, report_user))
        authenticate(self.client, report_user)
        grant(report_user, "attendance.leave-request.view", scope=RecordScope.OWN)

        self.assertEqual(self.client.get(LEAVE_REQUESTS).data["data"], [])
