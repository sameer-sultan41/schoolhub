"""`/staff-leave-requests`: submission checks, the visible set, HR's overrides, notices."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal
from unittest import mock
from zoneinfo import ZoneInfo

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework import status

from apps.attendance import uploads as attendance_uploads
from apps.attendance.models import (
    LeaveBalance,
    LeaveRequest,
    LeaveStatus,
    StaffAttendance,
    StaffAttendanceStatus,
)
from apps.attendance.tests.factories import GuardianFactory, StudentGuardianFactory
from apps.attendance.tests.test_leave import next_monday
from apps.attendance.tests.test_leave_api import LEAVE_REQUESTS, LeaveAPITestCase
from apps.hr_leave import uploads
from apps.hr_leave.leave_requests import eligibility, services
from apps.hr_leave.leave_requests.tests.base import (
    APPROVE,
    CREATE,
    MANAGE,
    URL,
    VIEW,
    StaffLeaveAPITestCase,
)
from apps.hr_leave.locks import staff_leave_lock
from apps.hr_leave.notifications import LEAVE_DECIDED, LEAVE_SUBMITTED, LEAVE_UNASSIGNED
from apps.hr_leave.tests.base import KARACHI
from apps.hr_leave.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    LeavePolicyFactory,
    LeaveTypeFactory,
    UserFactory,
    authenticate,
    configure_hr,
    disable_feature,
    grant,
)
from core.audit.models import AuditLog
from core.files.tests.factories import FileFactory
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.rbac.registry import registry
from core.tenancy.context import tenant_context

# UTC-5 (UTC-4 in summer): from 19:00 or 20:00 there, the UTC date is already the next day.
NEW_YORK = ZoneInfo("America/New_York")

ELIGIBILITY = "apps.hr_leave.leave_requests.eligibility.staff_step_eligibility"


class SubmitTests(StaffLeaveAPITestCase):
    def test_insufficient_balance_refused(self) -> None:
        with tenant_context(self.tenant.id):
            self.policy.annual_quota_days = Decimal("2.0")
            self.policy.save(update_fields=["annual_quota_days", "updated_at"])

        response = self.submit(days=3)

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(response), {"leave_type_id"})
        with tenant_context(self.tenant.id):
            self.assertFalse(LeaveRequest.objects.exists())

        self.assertEqual(self.submit(days=2).status_code, status.HTTP_201_CREATED)
        self.assertEqual(self.balance().pending_days, Decimal("2.0"))

    def test_unpaid_type_is_not_held_to_the_balance(self) -> None:
        with tenant_context(self.tenant.id):
            self.leave_type.is_paid = False
            self.leave_type.save(update_fields=["is_paid", "updated_at"])
            self.policy.annual_quota_days = Decimal("0.0")
            self.policy.save(update_fields=["annual_quota_days", "updated_at"])

        self.assertEqual(self.submit(days=3).status_code, status.HTTP_201_CREATED)
        self.assertEqual(self.balance().pending_days, Decimal("3.0"))

    def test_notice_period_refused_unless_on_behalf(self) -> None:
        with tenant_context(self.tenant.id):
            self.policy.min_notice_days = 30
            self.policy.save(update_fields=["min_notice_days", "updated_at"])

        own = self.submit()
        self.assertEqual(own.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(own), {"start_date"})

        past = next_monday() - datetime.timedelta(days=14)
        on_behalf = self.submit(self.hr, start=past, staff_id=str(self.staff.pk))
        self.assertEqual(on_behalf.status_code, status.HTTP_201_CREATED, on_behalf.json())
        self.assertEqual(on_behalf.json()["data"]["submitted_by"], str(self.hr.pk))

    def test_attachment_uploaded_by_someone_else_refused(self) -> None:
        """A colleague's leave attachment (say, their medical certificate) is not one's own to
        attach, and attaching it would let `attachment:download` serve it."""
        colleague = self.make_user(CREATE)
        with tenant_context(self.tenant.id):
            theirs = FileFactory(
                tenant=self.tenant,
                purpose=uploads.STAFF_LEAVE_ATTACHMENT.key,
                created_by=colleague.pk,
            )

        response = self.submit(attachment_file_id=str(theirs.pk))
        on_behalf = self.submit(
            self.hr, staff_id=str(self.staff.pk), attachment_file_id=str(theirs.pk)
        )

        for refused in (response, on_behalf):
            self.assertEqual(refused.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
            self.assertEqual(self.field_errors(refused), {"attachment_file_id"})
        with tenant_context(self.tenant.id):
            self.assertFalse(LeaveRequest.objects.exists())
            balances = list(LeaveBalance.objects.values_list("pending_days", flat=True))
        self.assertEqual([days for days in balances if days], [])

    def test_hr_filers_own_upload_is_accepted_on_behalf(self) -> None:
        with tenant_context(self.tenant.id):
            note = FileFactory(
                tenant=self.tenant,
                purpose=uploads.STAFF_LEAVE_ATTACHMENT.key,
                created_by=self.hr.pk,
            )

        response = self.submit(
            self.hr, staff_id=str(self.staff.pk), attachment_file_id=str(note.pk)
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["data"]["attachment_file_id"], str(note.pk))

    def test_student_leave_attachment_refused(self) -> None:
        """A staff request takes only the staff purpose, even for one's own upload."""
        with tenant_context(self.tenant.id):
            student_note = FileFactory(
                tenant=self.tenant,
                purpose=attendance_uploads.LEAVE_ATTACHMENT.key,
                created_by=self.user.pk,
            )

        response = self.submit(attachment_file_id=str(student_note.pk))

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(response), {"attachment_file_id"})

    def test_on_behalf_outside_hr_scope_is_404(self) -> None:
        """A person outside `.manage`'s scope is not confirmed to exist (ADR-0004)."""
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        campus_hr = self.make_user(
            MANAGE, CREATE, scope=RecordScope.CAMPUS, scope_ref=other_campus.pk
        )

        response = self.submit(campus_hr, staff_id=str(self.staff.pk))

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.tenant.id):
            self.assertFalse(LeaveRequest.objects.exists())

    def test_module_disabled_is_403(self) -> None:
        disable_feature(self.tenant, "module.hr")

        listed = self.get(self.user)
        created = self.submit()

        for response in (listed, created):
            self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
            self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_past_dates_refused_for_ones_own_request(self) -> None:
        response = self.submit(start=timezone.localdate() - datetime.timedelta(days=1), days=1)

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(response), {"start_date"})

    def test_yesterday_is_past_at_two_in_the_morning_school_time(self) -> None:
        """At 02:00 in Karachi it is still yesterday in UTC; the school's date decides."""
        today = timezone.localdate()
        yesterday = today - datetime.timedelta(days=1)

        with self.school_clock(datetime.datetime.combine(today, datetime.time(2), KARACHI)):
            response = self.submit(start=yesterday, days=1)

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(response), {"start_date"})

    def test_same_day_is_accepted_at_nine_in_the_evening_in_new_york(self) -> None:
        """At 21:00 in New York it is already tomorrow in UTC; today is still today there."""
        monday = next_monday()
        evening = datetime.datetime.combine(monday, datetime.time(21), NEW_YORK)

        with self.school_clock(evening, zone=NEW_YORK):
            response = self.submit(start=monday, days=1)

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_request_crossing_leave_year_is_refused(self) -> None:
        response = self.submit(start=self.year.end - datetime.timedelta(days=1), days=3)

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(response), {"end_date"})
        self.assertIn(self.year.end.isoformat(), response.json()["error"]["details"][0]["issue"])

    def test_session_gap_refused_with_message(self) -> None:
        configure_hr(self.tenant, leave_year={"basis": "session"})
        with tenant_context(self.tenant.id):
            AcademicSessionFactory(
                tenant=self.tenant,
                start_date=datetime.date(2020, 1, 1),
                end_date=datetime.date(2020, 12, 31),
            )
        start = next_monday()

        response = self.submit(start=start)

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        issue = response.json()["error"]["details"][0]["issue"]
        self.assertIn(f"No leave year covers {start.isoformat()}", issue)

    def test_overlap_refused_across_types(self) -> None:
        self.submitted()
        with tenant_context(self.tenant.id):
            other_type = LeaveTypeFactory(tenant=self.tenant)
            LeavePolicyFactory(tenant=self.tenant, leave_type=other_type)

        response = self.submit(leave_type_id=str(other_type.pk))

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(response), {"start_date"})


class VisibilityTests(StaffLeaveAPITestCase):
    """Decision 12 and the v4 union: every row resolves through the visible set."""

    def setUp(self) -> None:
        super().setUp()
        self.teacher = self.make_user(*registry.keys_for_role("teacher"))
        self.make_staff(self.teacher)
        self.colleague_request = self.submitted()

    def test_teacher_with_all_scope_cannot_read_colleague_request(self) -> None:
        detail = self.get(self.teacher, f"/{self.colleague_request.pk}")
        listed = self.get(self.teacher).json()["data"]

        self.assertEqual(detail.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(listed, [])
        self.assertEqual(
            [row["id"] for row in self.get(self.user).json()["data"]],
            [str(self.colleague_request.pk)],
        )

    def test_teacher_with_all_scope_refused_on_behalf_revoke_reassign_decide_as_admin(
        self,
    ) -> None:
        on_behalf = self.submit(self.teacher, staff_id=str(self.staff.pk))
        self.assertEqual(on_behalf.status_code, status.HTTP_403_FORBIDDEN)

        for action, body in (
            ("revoke", {"reason": "Wrong."}),
            ("reassign", {"assignee_user_id": str(self.teacher.pk), "reason": "Away."}),
            ("decide-as-admin", {"approve": True, "note": "Stuck."}),
        ):
            with self.subTest(action=action):
                response = self.act(self.teacher, self.colleague_request, action, body)

                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.reload(self.colleague_request.pk).status, LeaveStatus.PENDING)

    def test_teacher_cannot_cancel_or_list_approvals_of_colleague_request(self) -> None:
        cancel = self.act(self.teacher, self.colleague_request, "cancel")
        approvals = self.get(self.teacher, f"/{self.colleague_request.pk}/approvals")

        self.assertEqual(cancel.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(approvals.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.reload(self.colleague_request.pk).status, LeaveStatus.PENDING)

        own = self.get(self.user, f"/{self.colleague_request.pk}/approvals")
        self.assertEqual(own.status_code, status.HTTP_200_OK)
        self.assertEqual([row["step_kind"] for row in own.json()["data"]], ["any"])

    def test_campus_scoped_viewer_sees_off_campus_reports_to_request(self) -> None:
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        principal = self.make_user(
            VIEW, APPROVE, CREATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk
        )
        manager_record = self.make_staff(principal)
        report_user = self.make_user(CREATE)
        self.make_staff(report_user, campus=other_campus, reports_to=manager_record)
        stranger_user = self.make_user(CREATE)
        self.make_staff(stranger_user, campus=other_campus)
        self.set_chain({"kind": "reports_to"})
        reported = self.submitted(report_user)
        stranger = self.submitted(stranger_user)

        listed = {row["id"] for row in self.get(principal).json()["data"]}

        self.assertEqual(self.get(principal, f"/{reported.pk}").status_code, status.HTTP_200_OK)
        self.assertEqual(
            self.get(principal, f"/{stranger.pk}").status_code, status.HTTP_404_NOT_FOUND
        )
        # Their own campus through the view key, the off-campus report through the step.
        self.assertEqual(listed, {str(self.colleague_request.pk), str(reported.pk)})
        approved = self.act(principal, reported, "approve")
        self.assertEqual(approved.status_code, status.HTTP_200_OK, approved.json())

    def test_mine_narrows_a_manager_to_their_own_requests(self) -> None:
        """My leave: a manager lists a report's pending request (their step) without `mine`."""
        manager = self.make_user(APPROVE, CREATE)
        manager_record = self.make_staff(manager)
        report_user = self.make_user(CREATE)
        self.make_staff(report_user, reports_to=manager_record)
        self.set_chain({"kind": "reports_to"})
        reported = self.submitted(report_user)
        own = self.submitted(manager)

        everyone = {row["id"] for row in self.get(manager).json()["data"]}
        mine = [row["id"] for row in self.get(manager, mine="true").json()["data"]]
        others = {row["id"] for row in self.get(manager, mine="false").json()["data"]}

        self.assertIn(str(reported.pk), everyone)
        self.assertIn(str(own.pk), everyone)
        self.assertEqual(mine, [str(own.pk)])
        self.assertEqual(others, everyone - {str(own.pk)})

    def test_mine_narrows_campus_hr_to_their_own_requests(self) -> None:
        hr = self.make_user(
            *registry.keys_for_role("hr_staff"), scope=RecordScope.CAMPUS, scope_ref=self.campus.pk
        )
        self.make_staff(hr)
        own = self.submitted(hr)

        everyone = {row["id"] for row in self.get(hr).json()["data"]}
        mine = [row["id"] for row in self.get(hr, mine="true").json()["data"]]

        self.assertEqual(everyone, {str(self.colleague_request.pk), str(own.pk)})
        self.assertEqual(mine, [str(own.pk)])

    def test_mine_keeps_a_teacher_to_their_own_request(self) -> None:
        """`mine=true` returns the teacher's request and never the colleague's they cannot read."""
        own = self.submitted(self.teacher)

        mine = [row["id"] for row in self.get(self.teacher, mine="true").json()["data"]]
        others = self.get(self.teacher, mine="false").json()["data"]

        self.assertEqual(mine, [str(own.pk)])
        self.assertEqual(others, [])

    def test_attachment_download_scoped(self) -> None:
        with tenant_context(self.tenant.id):
            note = FileFactory(
                tenant=self.tenant,
                purpose=uploads.STAFF_LEAVE_ATTACHMENT.key,
                created_by=self.user.pk,
            )
        with_note = self.submitted(start=next_monday(2), attachment_file_id=str(note.pk))
        path = f"/{with_note.pk}/attachment:download"

        own = self.get(self.user, path)
        colleague = self.get(self.teacher, path)
        hr = self.get(self.hr, path)
        bare = self.get(self.user, f"/{self.colleague_request.pk}/attachment:download")

        self.assertEqual(own.status_code, status.HTTP_200_OK, own.json())
        self.assertTrue(own.json()["data"]["download_url"])
        self.assertEqual(colleague.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(hr.status_code, status.HTTP_200_OK)
        self.assertEqual(bare.status_code, status.HTTP_404_NOT_FOUND)


class QueueTests(StaffLeaveAPITestCase):
    def test_awaiting_me_lists_only_decidable(self) -> None:
        approver_staff_user = self.make_user(APPROVE, CREATE)
        self.make_staff(approver_staff_user)
        theirs = self.submitted()
        own = self.submitted(approver_staff_user)
        self.set_chain({"kind": "any"}, {"kind": "any"})
        decided_once = self.submitted(start=next_monday(3))
        self.assertEqual(
            self.act(approver_staff_user, decided_once, "approve").status_code, status.HTTP_200_OK
        )

        queue = self.get(approver_staff_user, awaiting_me="true").json()["data"]
        listed = self.get(approver_staff_user).json()["data"]
        hr_queue = self.get(self.hr, awaiting_me="true").json()["data"]

        self.assertEqual([row["id"] for row in queue], [str(theirs.pk)])
        self.assertEqual({row["id"] for row in listed}, {str(theirs.pk), str(own.pk)})
        self.assertEqual(hr_queue, [])
        self.assertEqual(
            {row["id"] for row in self.get(self.approver, awaiting_me="true").json()["data"]},
            {str(theirs.pk), str(own.pk), str(decided_once.pk)},
        )

    def queue_queries(self) -> tuple[int, list]:
        self.as_user(self.approver)
        with CaptureQueriesContext(connection) as captured:
            response = self.client.get(URL, {"awaiting_me": "true"})
        return len(captured), response.json()["data"]

    def test_awaiting_me_costs_no_query_per_row(self) -> None:
        for weeks in (1, 3, 5):
            self.submitted(start=next_monday(weeks), days=1)
        self.queue_queries()  # warm the per-user caches
        with_three, _ = self.queue_queries()
        self.submitted(start=next_monday(7), days=1)

        with_four, rows = self.queue_queries()

        self.assertEqual(len(rows), 4)
        self.assertEqual(with_four, with_three)

    def test_awaiting_me_narrows_by_the_approve_scope_in_sql(self) -> None:
        """Only rows the caller's approve scope can reach are checked one by one; a caller with
        no approve key is checked only against steps assigned to them."""
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        far_user = self.make_user(CREATE)
        self.make_staff(far_user, campus=other_campus)
        here = self.submitted()
        self.submitted(far_user)
        campus_approver = self.make_user(
            APPROVE, CREATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk
        )
        keyless = self.make_user(CREATE)

        with (
            tenant_context(self.tenant.id),
            mock.patch(ELIGIBILITY, wraps=eligibility.staff_step_eligibility) as checked,
        ):
            campus_queue = eligibility.decidable_request_ids(
                services.staff_requests(), campus_approver.pk
            )
            examined = {call.args[1].pk for call in checked.call_args_list}
            checked.reset_mock()
            keyless_queue = eligibility.decidable_request_ids(services.staff_requests(), keyless.pk)

        self.assertEqual(campus_queue, [here.pk])
        self.assertEqual(examined, {here.pk})
        self.assertEqual(keyless_queue, [])
        checked.assert_not_called()

    def test_bulk_approve_reports_per_item(self) -> None:
        approver_staff_user = self.make_user(APPROVE, CREATE)
        self.make_staff(approver_staff_user)
        theirs = self.submitted()
        own = self.submitted(approver_staff_user)
        missing = uuid.uuid4()

        self.as_user(approver_staff_user)
        response = self.client.post(
            f"{URL}:bulk-approve",
            {
                "items": [{"id": str(pk), "level": 1} for pk in (theirs.pk, own.pk, missing)],
                "note": "Fine.",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        results = {row["id"]: row for row in response.json()["data"]["results"]}
        self.assertEqual(results[str(theirs.pk)]["outcome"], "approved")
        self.assertEqual(results[str(own.pk)]["outcome"], "refused")
        self.assertEqual(results[str(own.pk)]["code"], "domain_rule_violation")
        self.assertEqual(results[str(missing)]["outcome"], "not_found")
        self.assertEqual(self.reload(theirs.pk).status, LeaveStatus.APPROVED)
        self.assertEqual(self.reload(own.pk).status, LeaveStatus.PENDING)
        self.assertEqual(self.balance().used_days, Decimal("3.0"))
        with tenant_context(self.tenant.id):
            audit = AuditLog.objects.get(action="approve", resource_id=theirs.pk)
            self.assertFalse(AuditLog.objects.filter(action="approve", resource_id=own.pk).exists())
        self.assertEqual(audit.before, {"status": "pending", "current_approval_level": 1})
        self.assertEqual(audit.after, {"status": "approved", "note": "Fine.", "bulk": True})

    def test_bulk_approve_locks_in_staff_id_order(self) -> None:
        """Decision 7: two bulk approvals over the same people cannot deadlock, because each
        takes the staff locks in one global order, whatever order the ids came in."""
        requests = [self.submitted()]
        for _ in range(3):
            user = self.make_user(CREATE)
            self.make_staff(user)
            requests.append(self.submitted(user))
        newest_first = sorted(requests, key=lambda row: row.staff_id, reverse=True)

        # The service, not the endpoint: the endpoint reads the rows back in its own order,
        # which could match `staff_id` order by chance and hide a missing sort.
        with (
            tenant_context(self.tenant.id),
            mock.patch(
                "apps.hr_leave.leave_requests.services.staff_leave_lock", wraps=staff_leave_lock
            ) as lock,
        ):
            outcomes = services.bulk_approve(
                requests=newest_first,
                levels={row.pk: row.current_approval_level for row in requests},
                actor_id=self.approver.pk,
                note=None,
                today=self.tenant.local_date(),
            )

        locked = [call.args[0] for call in lock.call_args_list]
        self.assertEqual(locked, sorted(row.staff_id for row in requests))
        self.assertNotEqual(locked, [row.staff_id for row in newest_first])
        self.assertEqual({row["outcome"] for row in outcomes}, {LeaveStatus.APPROVED})

    def test_bulk_approve_takes_at_most_fifty(self) -> None:
        self.as_user(self.approver)
        items = [{"id": str(uuid.uuid4()), "level": 1} for _ in range(51)]
        response = self.client.post(f"{URL}:bulk-approve", {"items": items}, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)


class OverrideTests(StaffLeaveAPITestCase):
    def test_revoke_releases_used_and_rows(self) -> None:
        start = timezone.localdate() - datetime.timedelta(days=2)
        request = self.submitted(self.hr, start=start, staff_id=str(self.staff.pk))
        self.assertEqual(self.act(self.approver, request, "approve").status_code, 200)
        with tenant_context(self.tenant.id):
            rows = StaffAttendance.objects.alive().filter(
                staff=self.staff, status=StaffAttendanceStatus.ON_LEAVE
            )
            self.assertEqual(rows.count(), 3)
        self.assertEqual(self.balance().used_days, Decimal("3.0"))

        response = self.act(self.hr, request, "revoke", {"reason": "  Wrong person.  "})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["status"], LeaveStatus.CANCELLED)
        balance = self.balance()
        self.assertEqual((balance.used_days, balance.pending_days), (Decimal(0), Decimal(0)))
        with tenant_context(self.tenant.id):
            self.assertEqual(rows.count(), 0)
        with tenant_context(self.tenant.id):
            audits = list(AuditLog.objects.filter(action="revoke", resource_id=request.pk))
        self.assertEqual(len(audits), 1)
        audit = audits[0]
        self.assertEqual(audit.before, {"status": LeaveStatus.APPROVED})
        self.assertEqual(audit.after["reason"], "Wrong person.")
        self.assertEqual(audit.after["withdrawn_rows"], 3)

    def test_revoke_pending_request_is_refused(self) -> None:
        """Revoke undoes an approved request; a pending one is cancelled instead."""
        request = self.submitted()

        response = self.act(self.hr, request, "revoke", {"reason": "Not needed."})

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(response), {"status"})
        self.assertEqual(self.reload(request.pk).status, LeaveStatus.PENDING)
        balance = self.balance()
        self.assertEqual((balance.pending_days, balance.used_days), (Decimal("3.0"), Decimal(0)))
        with tenant_context(self.tenant.id):
            self.assertFalse(AuditLog.objects.filter(action="revoke").exists())

    def test_revoke_refused_on_ones_own_request(self) -> None:
        hr_staff = self.make_staff(self.hr)
        request = self.submitted(self.hr)
        self.assertEqual(request.staff_id, hr_staff.pk)

        response = self.act(self.hr, request, "revoke", {"reason": "Mine."})

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.reload(request.pk).status, LeaveStatus.PENDING)

    def test_cancel_releases_the_hold(self) -> None:
        request = self.submitted()
        self.assertEqual(self.balance().pending_days, Decimal("3.0"))

        response = self.act(self.user, request, "cancel")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.balance().pending_days, Decimal(0))

    def test_reject_requires_a_note(self) -> None:
        request = self.submitted()

        missing = self.act(self.approver, request, "reject")
        blank = self.act(self.approver, request, "reject", {"note": "   "})
        response = self.act(self.approver, request, "reject", {"note": "Exams week."})

        for refused in (missing, blank):
            self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
            self.assertEqual(self.field_errors(refused), {"note"})
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(request.pk).status, LeaveStatus.REJECTED)

    def test_body_names_the_subjects_user(self) -> None:
        request = self.submitted()

        body = self.get(self.user, f"/{request.pk}").json()["data"]

        self.assertEqual(body["subject_user_id"], str(self.user.pk))

    def test_decide_as_admin_decides_a_stuck_step(self) -> None:
        self.set_chain({"kind": "reports_to"})
        manager_user = self.make_user()
        with tenant_context(self.tenant.id):
            self.staff.reports_to = self.make_staff(manager_user)
            self.staff.save(update_fields=["reports_to", "updated_at"])
        request = self.submitted()

        no_note = self.act(self.hr, request, "decide-as-admin", {"approve": True})
        response = self.act(self.hr, request, "decide-as-admin", {"approve": True, "note": "Away."})

        self.assertEqual(no_note.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(request.pk).status, LeaveStatus.APPROVED)
        with tenant_context(self.tenant.id):
            audits = AuditLog.objects.filter(action="decide-as-admin", resource_id=request.pk)
            self.assertEqual(audits.count(), 1)


class StaleLevelTests(StaffLeaveAPITestCase):
    """A decision names the step the user saw; one made from a stale screen is a 409."""

    def setUp(self) -> None:
        super().setUp()
        self.set_chain({"kind": "any"}, {"kind": "any"})
        # Eligible for step 2: holds the approve key and did not decide step 1.
        self.second = self.make_user(APPROVE, CREATE)
        self.request = self.submitted()
        approved = self.act(self.approver, self.request, "approve", {"level": 1})
        self.assertEqual(approved.status_code, status.HTTP_200_OK, approved.json())

    def assert_still_at_step_two(self) -> None:
        reloaded = self.reload(self.request.pk)
        self.assertEqual(
            (reloaded.status, reloaded.current_approval_level), (LeaveStatus.PENDING, 2)
        )
        self.assertEqual(self.steps(self.request), [(1, "any", "approved"), (2, "any", "pending")])
        balance = self.balance()
        self.assertEqual((balance.pending_days, balance.used_days), (Decimal("3.0"), Decimal(0)))

    def test_approve_with_stale_level_is_409_and_changes_nothing(self) -> None:
        response = self.act(self.second, self.request, "approve", {"level": 1})

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        self.assertEqual(response.json()["error"]["code"], "conflict")
        self.assert_still_at_step_two()

    def test_reject_with_stale_level_is_409(self) -> None:
        response = self.act(self.second, self.request, "reject", {"level": 1, "note": "No."})

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        self.assert_still_at_step_two()

    def test_same_user_double_submit_is_409(self) -> None:
        """The level check runs before rule 3, so a repeated click is a 409, not a 422.

        The approver also holds the view key: without it, a decided step leaves the request
        outside their visible set, and the repeat is a 404 before any rule runs.
        """
        viewer = self.make_user(APPROVE, CREATE, VIEW)
        request = self.submitted(start=next_monday(3))
        self.assertEqual(self.act(viewer, request, "approve", {"level": 1}).status_code, 200)

        response = self.act(viewer, request, "approve", {"level": 1})

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        self.assertEqual(self.reload(request.pk).current_approval_level, 2)

    def test_decide_as_admin_with_stale_level_is_409(self) -> None:
        response = self.act(
            self.hr, self.request, "decide-as-admin", {"level": 1, "approve": True, "note": "Away."}
        )

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        self.assert_still_at_step_two()
        with tenant_context(self.tenant.id):
            self.assertFalse(AuditLog.objects.filter(action="decide-as-admin").exists())

    def test_decide_as_admin_double_submit_is_409(self) -> None:
        request = self.submitted(start=next_monday(3))
        body = {"level": 1, "approve": True, "note": "Away."}
        self.assertEqual(self.act(self.hr, request, "decide-as-admin", body).status_code, 200)

        response = self.act(self.hr, request, "decide-as-admin", body)

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        self.assertEqual(self.reload(request.pk).current_approval_level, 2)

    def test_reassign_with_stale_level_is_409_and_moves_no_step(self) -> None:
        stand_in = self.make_user(APPROVE, CREATE)
        self.make_staff(stand_in)
        body = {"assignee_user_id": str(stand_in.pk), "reason": "Away."}

        stale = self.act(self.hr, self.request, "reassign", {**body, "level": 1})

        self.assertEqual(stale.status_code, status.HTTP_409_CONFLICT, stale.json())
        with tenant_context(self.tenant.id):
            steps = self.request.approvals.alive()
            assignees = set(steps.values_list("assignee_user_id", flat=True))
        self.assertNotIn(stand_in.pk, assignees)
        fresh = self.act(self.hr, self.request, "reassign", {**body, "level": 2})
        self.assertEqual(fresh.status_code, status.HTTP_200_OK, fresh.json())

    def test_bulk_approve_stale_item_is_refused(self) -> None:
        other_user = self.make_user(CREATE)
        self.make_staff(other_user)
        fresh = self.submitted(other_user)

        self.as_user(self.second)
        response = self.client.post(
            f"{URL}:bulk-approve",
            {
                "items": [
                    {"id": str(fresh.pk), "level": 1},
                    {"id": str(self.request.pk), "level": 1},
                ]
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        results = {row["id"]: row for row in response.json()["data"]["results"]}
        self.assertEqual(results[str(fresh.pk)]["outcome"], LeaveStatus.PENDING)
        self.assertEqual(results[str(self.request.pk)]["outcome"], "refused")
        self.assertEqual(results[str(self.request.pk)]["code"], "conflict")
        self.assertEqual(self.reload(fresh.pk).current_approval_level, 2)
        self.assert_still_at_step_two()

    def test_level_is_required(self) -> None:
        url = f"{URL}/{self.request.pk}"
        calls = (
            (self.second, ":approve", {}),
            (self.second, ":reject", {"note": "No."}),
            (self.hr, ":decide-as-admin", {"approve": True, "note": "Away."}),
            (self.hr, ":reassign", {"assignee_user_id": str(self.second.pk), "reason": "x"}),
        )
        for user, action, body in calls:
            with self.subTest(action=action):
                self.as_user(user)
                response = self.client.post(f"{url}{action}", body, format="json")

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.field_errors(response), {"level"})
        self.as_user(self.second)
        bulk = self.client.post(
            f"{URL}:bulk-approve", {"items": [{"id": str(self.request.pk)}]}, format="json"
        )
        self.assertEqual(bulk.status_code, status.HTTP_400_BAD_REQUEST)
        self.assert_still_at_step_two()


class NotificationTests(StaffLeaveAPITestCase):
    def recipients(self, event_key: str, request: LeaveRequest) -> set:
        with tenant_context(self.tenant.id):
            rows = Notification.objects.filter(event_key=event_key, source_id=request.pk)
            return set(rows.values_list("user_id", flat=True))

    def test_submitted_notifies_current_step(self) -> None:
        self.set_chain({"kind": "reports_to"}, {"kind": "any"})
        manager_user = self.make_user(CREATE)
        with tenant_context(self.tenant.id):
            self.staff.reports_to = self.make_staff(manager_user)
            self.staff.save(update_fields=["reports_to", "updated_at"])

        request = self.submitted()

        self.assertEqual(self.recipients(LEAVE_SUBMITTED, request), {manager_user.pk})
        self.act(manager_user, request, "approve")
        self.assertEqual(
            self.recipients(LEAVE_SUBMITTED, request), {manager_user.pk, self.approver.pk}
        )

    def test_intermediate_step_decision_notifies_requester(self) -> None:
        """§12: the requester hears of each step decided; HR only of the final decision."""
        self.set_chain({"kind": "any"}, {"kind": "any"})
        second = self.make_user(APPROVE, CREATE)
        request = self.submitted()

        self.act(self.approver, request, "approve")

        self.assertEqual(self.recipients(LEAVE_DECIDED, request), {self.user.pk})
        with tenant_context(self.tenant.id):
            notice = Notification.objects.get(event_key=LEAVE_DECIDED, source_id=request.pk)
        self.assertIn("step 1 of 2", notice.body)
        self.act(second, request, "approve")
        self.assertEqual(self.recipients(LEAVE_DECIDED, request), {self.user.pk, self.hr.pk})

    def test_final_decision_notifies_requester_and_hr(self) -> None:
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        off_campus_hr = self.make_user(
            MANAGE, CREATE, scope=RecordScope.CAMPUS, scope_ref=other_campus.pk
        )
        request = self.submitted()

        self.act(self.approver, request, "approve")

        self.assertEqual(self.recipients(LEAVE_DECIDED, request), {self.user.pk, self.hr.pk})
        self.assertNotIn(off_campus_hr.pk, self.recipients(LEAVE_DECIDED, request))

    def test_step_no_one_may_decide_is_sent_to_hr_for_reassignment(self) -> None:
        """HR files for the only approver (the principal) on an `any` chain: the subject and the
        submitter are excluded, so the step has no one, and the other HR users are told."""
        self.set_chain({"kind": "any"})
        principal_staff = self.make_staff(self.approver)
        other_hr = self.make_user(MANAGE, CREATE)
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        off_campus_hr = self.make_user(
            MANAGE, CREATE, scope=RecordScope.CAMPUS, scope_ref=other_campus.pk
        )

        request = self.submitted(self.hr, staff_id=str(principal_staff.pk))

        # The chain's own step skips (no one); the fallback `any` step has no one either.
        self.assertEqual(self.steps(request), [(1, "any", "skipped"), (2, "any", "pending")])
        self.assertEqual(self.recipients(LEAVE_SUBMITTED, request), set())
        told = self.recipients(LEAVE_UNASSIGNED, request)
        self.assertEqual(told, {other_hr.pk})
        self.assertNotIn(off_campus_hr.pk, told)


class StaffAttachmentOnStudentLeaveTests(LeaveAPITestCase):
    """`/leave-requests` checks who uploaded a file only for a restricted principal, so a
    staff leave document must not share the student purpose: a staff account linked to a
    child could attach a colleague's note to the child's request and read it there (and so
    could the child's guardians)."""

    def test_staff_leave_attachment_refused_on_student_request(self) -> None:
        colleague = UserFactory(tenant=self.tenant)
        grant(self.approver, "attendance.leave-request.create", scope=RecordScope.ALL)
        with tenant_context(self.tenant.id):
            StudentGuardianFactory(
                tenant=self.tenant,
                student=self.students[0],
                guardian=GuardianFactory(tenant=self.tenant, user_id=self.approver.pk),
                has_portal_access=True,
            )
            staff_note = FileFactory(
                tenant=self.tenant,
                purpose=uploads.STAFF_LEAVE_ATTACHMENT.key,
                created_by=colleague.pk,
            )
            student_note = FileFactory(
                tenant=self.tenant,
                purpose=attendance_uploads.LEAVE_ATTACHMENT.key,
                created_by=self.approver.pk,
            )
        authenticate(self.client, self.approver)

        refused = self.client.post(
            LEAVE_REQUESTS, self.body(attachment_file_id=str(staff_note.pk)), format="json"
        )
        accepted = self.client.post(
            LEAVE_REQUESTS, self.body(attachment_file_id=str(student_note.pk)), format="json"
        )

        self.assertEqual(refused.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(
            {detail["field"] for detail in refused.json()["error"]["details"]},
            {"attachment_file_id"},
        )
        # The route itself is open to this caller: the refusal is the purpose.
        self.assertEqual(accepted.status_code, status.HTTP_201_CREATED, accepted.json())
