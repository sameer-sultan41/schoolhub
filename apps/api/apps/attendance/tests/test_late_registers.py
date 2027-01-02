"""A locked day's register is saved only after a second person approves it (§5.5, ADR-0081)."""

from __future__ import annotations

import datetime
from unittest import mock

from rest_framework import status

from apps.attendance import services
from apps.attendance.models import (
    AttendanceStatus,
    CorrectionStatus,
    LateRegister,
    StudentAttendance,
)
from apps.attendance.tests.base import AttendanceAPITestCase
from apps.attendance.tests.factories import (
    MARKING_DATE,
    CampusFactory,
    ClassFactory,
    SectionFactory,
    StudentAttendanceFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    configure_academic,
    enable_feature,
    give_guardian_account,
    grant,
)
from apps.attendance.tests.test_attendance_mode import PeriodModeTestCase
from apps.school_organization.models import SessionStatus
from apps.school_organization.tests.factories import grant_default_role
from apps.student_management.models import EnrollmentStatus, StudentEnrollment
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

BULK_MARK = "/api/v1/student-attendance:bulk-mark"
REGISTER = "/api/v1/student-attendance/register"
LATE = "/api/v1/late-registers"
MARK = "attendance.student-attendance.mark"
SEND = "attendance.correction.create"
APPROVE = "attendance.correction.approve"
YESTERDAY = MARKING_DATE - datetime.timedelta(days=1)
REASON = "The class teacher was away."


class LateRegisterMixin:
    """A class teacher who sends and a principal who decides, over `AttendanceAPITestCase`."""

    def set_up_people(self) -> None:
        grant(self.teacher_user, MARK, SEND, scope=RecordScope.ASSIGNED)
        self.principal = UserFactory(tenant=self.tenant)
        grant(self.principal, APPROVE, scope=RecordScope.ALL)
        authenticate(self.client, self.teacher_user)

    def body(self, *, on_date=YESTERDAY, students=None, period=None, **fields) -> dict:
        students = self.students if students is None else students
        body = {
            "section_id": str(self.section.pk),
            "attendance_date": on_date.isoformat(),
            "entries": [
                {"student_id": str(student.pk), "status": AttendanceStatus.PRESENT}
                for student in students
            ],
            "reason": REASON,
            **fields,
        }
        if period is not None:
            body["period_id"] = str(period.pk)
        return body

    def send(self, **fields):
        return self.client.post(LATE, self.body(**fields), format="json")

    def sent(self, **fields) -> str:
        response = self.send(**fields)
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        return response.json()["data"]["id"]

    def save_row(self, student) -> None:
        with tenant_context(self.tenant.id):
            StudentAttendanceFactory(
                tenant=self.tenant,
                student=student,
                section=self.section,
                academic_session=self.session,
                attendance_date=YESTERDAY,
                marked_by=self.user.pk,
            )

    def act(self, pk: str, action: str, user=None, **body):
        authenticate(self.client, user or self.principal)
        return self.client.post(f"{LATE}/{pk}:{action}", body, format="json")

    def saved(self) -> dict:
        with tenant_context(self.tenant.id):
            return {row.student_id: row for row in StudentAttendance.objects.alive()}

    def status_of(self, pk: str) -> str:
        with tenant_context(self.tenant.id):
            return LateRegister.objects.get(pk=pk).status

    def assert_still_waiting_and_unsaved(self, pk: str, saved: int = 0) -> None:
        self.assertEqual(self.status_of(pk), CorrectionStatus.PENDING)
        self.assertEqual(len(self.saved()), saved)

    def fields(self, response) -> set[str]:
        return {detail["field"] for detail in response.json()["error"]["details"]}


class LateRegisterTestCase(LateRegisterMixin, AttendanceAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.set_up_people()


class SendingTests(LateRegisterTestCase):
    def test_a_locked_day_cannot_be_marked_directly(self) -> None:
        refused = self.client.post(BULK_MARK, self.body(), format="json")
        today = self.client.post(BULK_MARK, self.body(on_date=MARKING_DATE), format="json")

        self.assertEqual(refused.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(today.status_code, status.HTTP_200_OK, today.json())
        self.assertEqual({row.attendance_date for row in self.saved().values()}, {MARKING_DATE})

    def test_a_day_inside_a_longer_window_is_marked_directly(self) -> None:
        configure_academic(self.tenant, attendance_lock_window_days=3)

        late = self.send()
        direct = self.client.post(BULK_MARK, self.body(), format="json")

        self.assertEqual(late.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.fields(late), {"attendance_date"})
        self.assertEqual(direct.status_code, status.HTTP_200_OK, direct.json())

    def test_sending_saves_no_marks(self) -> None:
        response = self.send()

        data = response.json()["data"]
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(data["status"], CorrectionStatus.PENDING)
        self.assertEqual(data["requested_by"], str(self.teacher_user.pk))
        self.assertEqual(
            data["counts"], {"present": 3, "absent": 0, "late": 0, "half_day": 0, "excused": 0}
        )
        self.assertEqual(self.saved(), {})

    def test_a_reason_is_required(self) -> None:
        response = self.send(reason="")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_a_second_request_for_the_same_register_is_refused(self) -> None:
        self.sent()

        self.assertEqual(self.send().status_code, status.HTTP_409_CONFLICT)

    def test_a_retry_with_the_same_key_returns_the_first_answer(self) -> None:
        first, retry = (
            self.client.post(LATE, self.body(), format="json", HTTP_IDEMPOTENCY_KEY="late-1")
            for _ in range(2)
        )

        self.assertEqual(retry.status_code, status.HTTP_201_CREATED)
        self.assertEqual(retry.json()["data"]["id"], first.json()["data"]["id"])

    def test_a_student_with_a_record_is_refused(self) -> None:
        self.save_row(self.students[0])

        self.assertEqual(self.send().status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(self.send(students=self.students[1:]).status_code, status.HTTP_201_CREATED)

    def test_the_sender_must_be_able_to_mark_the_section(self) -> None:
        elsewhere = self.send(section_id=str(self.other_section.pk))
        hr, marker_only = UserFactory.create_batch(2, tenant=self.tenant)
        grant(hr, SEND, scope=RecordScope.ALL)
        grant(marker_only, MARK, scope=RecordScope.ALL)
        authenticate(self.client, hr)
        by_hr = self.send()
        authenticate(self.client, marker_only)
        without_the_key = self.send()

        self.assertEqual(elsewhere.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.fields(elsewhere), {"section_id"})
        self.assertEqual(by_hr.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(without_the_key.status_code, status.HTTP_403_FORBIDDEN)

    def test_a_default_school_admin_sends_but_does_not_decide_their_own(self) -> None:
        admin = UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            grant_default_role(admin, "school_admin")
        authenticate(self.client, admin)
        pk = self.sent()

        for action in ("approve", "reject"):
            response = self.act(pk, action, user=admin)
            self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
            self.assertEqual(self.fields(response), {"reviewed_by"})
        self.assert_still_waiting_and_unsaved(pk)

    def test_the_register_says_it_is_waiting(self) -> None:
        def waiting() -> dict | None:
            authenticate(self.client, self.teacher_user)
            query = {"section_id": str(self.section.pk), "date": YESTERDAY.isoformat()}
            return self.client.get(REGISTER, query).json()["meta"]["late_register"]

        self.assertIsNone(waiting())
        pk = self.sent()
        self.assertEqual(waiting()["id"], pk)
        self.assertEqual(waiting()["requested_by"], str(self.teacher_user.pk))
        self.act(pk, "reject")
        self.assertIsNone(waiting())


class DecidingTests(LateRegisterTestCase):
    def test_approval_saves_the_marks_as_the_senders(self) -> None:
        configure_academic(
            self.tenant, day_window={"start": "08:00", "end": "14:00", "grace_minutes": 10}
        )
        late, half, _ = self.students
        body = self.body()
        body["entries"][0] |= {
            "status": AttendanceStatus.LATE,
            "check_in_time": "09:00",
            "remarks": "Bus broke down",
        }
        body["entries"][1] |= {"status": AttendanceStatus.HALF_DAY, "check_out_time": "11:30"}
        pk = self.client.post(LATE, body, format="json").json()["data"]["id"]

        response = self.act(pk, "approve", review_note="Seen")

        rows = self.saved()
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["status"], CorrectionStatus.APPROVED)
        self.assertEqual(response.json()["data"]["reviewed_by"], str(self.principal.pk))
        self.assertEqual(len(rows), 3)
        self.assertEqual({row.attendance_date for row in rows.values()}, {YESTERDAY})
        self.assertEqual({row.marked_by for row in rows.values()}, {self.teacher_user.pk})
        self.assertEqual(rows[late.pk].status, AttendanceStatus.LATE)
        self.assertEqual(rows[late.pk].check_in_time, datetime.time(9))
        self.assertEqual(rows[late.pk].remarks, "Bus broke down")
        self.assertEqual(rows[late.pk].late_minutes, 60)
        self.assertEqual(rows[half.pk].check_out_time, datetime.time(11, 30))
        with tenant_context(self.tenant.id):
            self.assertEqual(AuditLog.objects.filter(action="mark").count(), 3)
            self.assertEqual(AuditLog.objects.filter(action="approve").count(), 1)

    def test_approval_alerts_nobody(self) -> None:
        give_guardian_account(self.tenant, *self.students)
        body = self.body()
        for entry in body["entries"]:
            entry["status"] = AttendanceStatus.ABSENT
        pk = self.client.post(LATE, body, format="json").json()["data"]["id"]

        with mock.patch.object(services, "_queue_alerts") as queued:
            self.act(pk, "approve")

        self.assertEqual(len(self.saved()), 3)
        queued.assert_not_called()

    def test_rejection_saves_nothing_and_lets_the_teacher_send_again(self) -> None:
        pk = self.sent()

        response = self.act(pk, "reject", review_note="Ask the office first")

        self.assertEqual(response.json()["data"]["review_note"], "Ask the office first")
        self.assertEqual(self.saved(), {})
        authenticate(self.client, self.teacher_user)
        self.assertEqual(self.send().status_code, status.HTTP_201_CREATED)

    def test_a_decided_request_cannot_be_decided_again(self) -> None:
        pk = self.sent()
        self.act(pk, "approve")

        self.assertEqual(self.act(pk, "reject").status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(self.status_of(pk), CorrectionStatus.APPROVED)

    def test_a_record_written_since_stops_the_approval(self) -> None:
        pk = self.sent()
        self.save_row(self.students[0])

        response = self.act(pk, "approve")

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.assert_still_waiting_and_unsaved(pk, saved=1)

    def test_a_student_who_left_stops_the_approval(self) -> None:
        pk = self.sent()
        with tenant_context(self.tenant.id):
            StudentEnrollment.objects.filter(student=self.students[0]).update(
                status=EnrollmentStatus.WITHDRAWN
            )

        response = self.act(pk, "approve")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(
            [row["student_id"] for row in response.json()["error"]["meta"]["rows"]],
            [str(self.students[0].pk)],
        )
        self.assert_still_waiting_and_unsaved(pk)

    def test_leave_approved_since_stops_the_approval(self) -> None:
        pk = self.sent()
        with tenant_context(self.tenant.id):
            StudentAttendanceFactory(
                tenant=self.tenant,
                student=self.students[0],
                section=self.section,
                academic_session=self.session,
                attendance_date=YESTERDAY,
                status=AttendanceStatus.ON_LEAVE,
                marked_by=self.user.pk,
            )

        response = self.act(pk, "approve")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(
            response.json()["error"]["meta"]["rows"][0]["issue"], services.ON_APPROVED_LEAVE
        )
        self.assert_still_waiting_and_unsaved(pk, saved=1)

    def test_a_request_from_a_closed_session_can_only_be_rejected(self) -> None:
        pk = self.sent()
        with tenant_context(self.tenant.id):
            self.session.status = SessionStatus.CLOSED
            self.session.save(update_fields=["status"])

        approved = self.act(pk, "approve")
        rejected = self.act(pk, "reject")

        self.assertEqual(approved.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertIn("cannot be modified", approved.json()["error"]["message"])
        self.assertEqual(rejected.status_code, status.HTTP_200_OK, rejected.json())
        self.assertEqual(self.saved(), {})

    def test_the_sender_can_withdraw_and_send_again(self) -> None:
        pk = self.sent()

        by_another = self.act(pk, "cancel")
        withdrawn = self.act(pk, "cancel", user=self.teacher_user)
        again = self.act(pk, "cancel", user=self.teacher_user)

        # The principal holds no send key, so the route refuses before the row is looked up.
        self.assertEqual(by_another.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(withdrawn.json()["data"]["status"], CorrectionStatus.CANCELLED)
        self.assertEqual(again.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(self.send().status_code, status.HTTP_201_CREATED)

    def test_another_senders_request_cannot_be_withdrawn(self) -> None:
        pk = self.sent()
        colleague = UserFactory(tenant=self.tenant)
        grant(colleague, MARK, SEND, APPROVE, scope=RecordScope.ALL)

        response = self.act(pk, "cancel", user=colleague)

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.status_of(pk), CorrectionStatus.PENDING)


class ReadingTests(LateRegisterTestCase):
    def listed(self, user, query: str = "") -> list[str]:
        authenticate(self.client, user)
        return [row["id"] for row in self.client.get(f"{LATE}{query}").json()["data"]]

    def test_the_detail_names_every_student(self) -> None:
        pk = self.sent()
        authenticate(self.client, self.principal)

        entries = self.client.get(f"{LATE}/{pk}").json()["data"]["entries"]

        self.assertCountEqual(
            [(entry["student_name"], entry["admission_number"]) for entry in entries],
            [(student.full_name, student.admission_number) for student in self.students],
        )

    def test_each_reader_sees_their_own_and_what_they_may_approve(self) -> None:
        """HR holds the send key over the whole school, for staff corrections only."""
        pk = self.sent()
        hr, here, elsewhere = UserFactory.create_batch(3, tenant=self.tenant)
        grant(hr, SEND, scope=RecordScope.ALL)
        grant(here, APPROVE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        grant(elsewhere, APPROVE, scope=RecordScope.CAMPUS, scope_ref=other_campus.pk)

        self.assertEqual(self.listed(self.teacher_user), [pk])
        self.assertEqual(self.listed(self.principal), [pk])
        self.assertEqual(self.listed(here), [pk])
        for outsider in (hr, elsewhere):
            self.assertEqual(self.listed(outsider), [])
            self.assertEqual(self.client.get(f"{LATE}/{pk}").status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(
            self.act(pk, "approve", user=elsewhere).status_code, status.HTTP_404_NOT_FOUND
        )

    def test_the_queue_filters_by_status_and_sender(self) -> None:
        pk = self.sent()

        self.assertEqual(self.listed(self.principal, "?status=pending"), [pk])
        self.assertEqual(self.listed(self.principal, "?status=approved"), [])
        self.assertEqual(self.listed(self.principal, "?mine=true"), [])
        self.assertEqual(self.listed(self.teacher_user, "?mine=true"), [pk])


class CrossTenantTests(LateRegisterTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.foreign_pk = self.sent()
        self.foreign = self.body()
        self.other = TenantFactory()
        enable_feature(self.other, "module.attendance")
        self.outsider = UserFactory(tenant=self.other)
        grant(self.outsider, MARK, SEND, APPROVE, scope=RecordScope.ALL)
        authenticate(self.client, self.outsider)

    def test_another_schools_request_is_not_there(self) -> None:
        self.assertEqual(self.client.get(LATE).json()["data"], [])
        self.assertEqual(
            self.client.get(f"{LATE}/{self.foreign_pk}").status_code, status.HTTP_404_NOT_FOUND
        )
        for action in ("approve", "reject", "cancel"):
            response = self.act(self.foreign_pk, action, user=self.outsider)
            self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND, action)
        self.assertEqual(self.status_of(self.foreign_pk), CorrectionStatus.PENDING)

    def test_another_schools_session_or_section_is_a_404(self) -> None:
        with_session = {**self.foreign, "academic_session_id": str(self.session.pk)}

        self.assertEqual(
            self.client.post(LATE, with_session, format="json").status_code,
            status.HTTP_404_NOT_FOUND,
        )
        authenticate(self.client, self.teacher_user)
        with tenant_context(self.other.id):
            section = SectionFactory(
                tenant=self.other,
                school_class=ClassFactory(tenant=self.other),
                campus=CampusFactory(tenant=self.other),
            )
        self.assertEqual(
            self.send(section_id=str(section.pk)).status_code, status.HTTP_404_NOT_FOUND
        )


class PeriodRegisterTests(LateRegisterMixin, PeriodModeTestCase):
    """The fixture's lessons recur weekly on today's weekday, so the late day is a week ago."""

    LAST_WEEK = MARKING_DATE - datetime.timedelta(days=7)

    def setUp(self) -> None:
        super().setUp()
        self.set_up_people()

    def test_each_period_is_its_own_request(self) -> None:
        self.sent(period=self.p1, on_date=self.LAST_WEEK)

        again = self.send(period=self.p1, on_date=self.LAST_WEEK)
        another = self.send(period=self.p2, on_date=self.LAST_WEEK)

        self.assertEqual(again.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(another.status_code, status.HTTP_201_CREATED, another.json())

    def test_daily_leave_since_stops_a_periods_approval(self) -> None:
        pk = self.sent(period=self.p1, on_date=self.LAST_WEEK)
        with tenant_context(self.tenant.id):
            StudentAttendanceFactory(
                tenant=self.tenant,
                student=self.students[0],
                section=self.section,
                academic_session=self.session,
                attendance_date=self.LAST_WEEK,
                status=AttendanceStatus.ON_LEAVE,
                marked_by=self.user.pk,
            )

        response = self.act(pk, "approve")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assert_still_waiting_and_unsaved(pk, saved=1)

    def test_a_request_from_before_a_mode_switch_can_only_be_rejected(self) -> None:
        pk = self.sent(period=self.p1, on_date=self.LAST_WEEK)
        configure_academic(self.tenant, attendance_mode="daily")

        approved = self.act(pk, "approve")
        rejected = self.act(pk, "reject")

        self.assertEqual(self.fields(approved), {"period_id"})
        self.assertEqual(rejected.status_code, status.HTTP_200_OK, rejected.json())
