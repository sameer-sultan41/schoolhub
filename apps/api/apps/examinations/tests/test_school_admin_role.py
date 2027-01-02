"""What the default `school_admin` role does in this module (examinations.md §4).

Signed in with the role's registered keys. `exams.marks.update` is not covered: no endpoint
reads it.
"""

from __future__ import annotations

from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework import status
from rest_framework.test import APIClient

from apps.examinations import services
from apps.examinations.models import AdmitCard, ExamSchedule, ExamStatus, Marks
from apps.examinations.tests.factories import (
    CampusFactory,
    SectionFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.examinations.tests.test_admit_cards import AdmitCardTestCase
from apps.examinations.tests.test_marks import MarksTestCase
from apps.examinations.tests.test_schedules import ScheduleTestCase
from apps.school_organization.tests.factories import grant_default_role
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

SCHEDULES = "/api/v1/exam-schedules"


class SchoolAdminMixin:
    def school_admin(self, *, campus=None) -> APIClient:
        """A client holding the default role, for the whole school or for one campus."""
        user = UserFactory(tenant=self.tenant)
        if campus is None:
            grant_default_role(user, "school_admin")
        else:
            grant_default_role(user, "school_admin", scope=RecordScope.CAMPUS, scope_ref=campus.pk)
        client = APIClient()
        authenticate(client, user)
        return client

    def far_section(self):
        """A section of the same class on another campus, with one student on its roll."""
        with tenant_context(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
            section = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=campus
            )
            student = StudentFactory(tenant=self.tenant, campus=campus)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=student,
                academic_session=self.session,
                school_class=self.school_class,
                section=section,
            )
        return section, student


class SchoolAdminSchedulingTests(SchoolAdminMixin, ScheduleTestCase):
    def payload(self, section) -> dict:
        return {
            "exam_subject_id": str(self.exam_subject.pk),
            "section_id": str(section.pk),
            "exam_date": str(self.day),
            "start_time": "09:00",
            "end_time": "11:00",
        }

    def assert_out_of_scope(self, response) -> None:
        self.assertEqual(response.status_code, 422, response.json())
        self.assertEqual(
            [detail["field"] for detail in response.json()["error"]["details"]], ["section_id"]
        )

    def test_a_school_admin_schedules_moves_and_publishes_a_paper(self) -> None:
        admin = self.school_admin()

        created = admin.post(SCHEDULES, self.payload(self.section), format="json")
        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())
        moved = admin.patch(
            f"{SCHEDULES}/{created.json()['data']['id']}", {"end_time": "12:00"}, format="json"
        )
        self.assertEqual(moved.status_code, status.HTTP_200_OK, moved.json())
        published = admin.post(f"/api/v1/exams/{self.exam.pk}:publish-schedule")
        self.assertEqual(published.status_code, status.HTTP_200_OK, published.json())

    def test_a_one_campus_admin_schedules_their_own_campus(self) -> None:
        response = self.school_admin(campus=self.campus).post(
            SCHEDULES, self.payload(self.section), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_a_one_campus_admin_cannot_schedule_another_campus(self) -> None:
        far, _ = self.far_section()

        response = self.school_admin(campus=self.campus).post(
            SCHEDULES, self.payload(far), format="json"
        )

        self.assert_out_of_scope(response)
        with tenant_context(self.tenant.id):
            self.assertFalse(ExamSchedule.objects.filter(section=far).exists())
            self.assertFalse(AuditLog.objects.filter(action="create").exists())

    def test_a_one_campus_admin_cannot_publish_the_schedule(self) -> None:
        with tenant_context(self.tenant.id):
            self.sitting(room=self.room)

        response = self.school_admin(campus=self.campus).post(
            f"/api/v1/exams/{self.exam.pk}:publish-schedule"
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN, response.json())
        self.assertIn("whole-school access", str(response.json()))
        with tenant_context(self.tenant.id):
            self.exam.refresh_from_db()
        self.assertEqual(self.exam.status, ExamStatus.DRAFT)

    def test_a_one_campus_admin_cannot_move_a_sitting_to_another_campus(self) -> None:
        far, _ = self.far_section()
        with tenant_context(self.tenant.id):
            sitting = self.sitting(room=self.room)

        response = self.school_admin(campus=self.campus).patch(
            f"{SCHEDULES}/{sitting.pk}", {"section_id": str(far.pk)}, format="json"
        )

        self.assert_out_of_scope(response)
        with tenant_context(self.tenant.id):
            sitting.refresh_from_db()
        self.assertEqual(sitting.section_id, self.section.pk)


class AssignedSchedulerTests(SchoolAdminMixin, ScheduleTestCase):
    """A scheduler scoped `assigned` reaches sections they teach, not ones they invigilate."""

    def setUp(self) -> None:
        super().setUp()
        grant(
            self.subject_teacher_user,
            "exams.schedule.view",
            "exams.schedule.create",
            "exams.schedule.update",
            scope=RecordScope.ASSIGNED,
        )
        self.scheduler = APIClient()
        authenticate(self.scheduler, self.subject_teacher_user)

    def create(self, section):
        return self.scheduler.post(
            SCHEDULES,
            {
                "exam_subject_id": str(self.exam_subject.pk),
                "section_id": str(section.pk),
                "exam_date": str(self.day),
                "start_time": "09:00",
                "end_time": "11:00",
                "invigilator_staff_id": str(self.subject_teacher.pk),
            },
            format="json",
        )

    def test_naming_yourself_invigilator_does_not_open_a_section(self) -> None:
        taught = self.create(self.section)
        untaught = self.create(self.other_section)

        self.assertEqual(taught.status_code, status.HTTP_201_CREATED, taught.json())
        self.assertEqual(untaught.status_code, 422, untaught.json())

    def test_an_invigilator_can_hand_their_sitting_to_a_colleague(self) -> None:
        with tenant_context(self.tenant.id):
            sitting = self.sitting(
                section=self.other_section, room=self.room, invigilator_staff=self.subject_teacher
            )

        response = self.scheduler.patch(
            f"{SCHEDULES}/{sitting.pk}",
            {"invigilator_staff_id": str(self.teacher.pk)},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())


class SchoolAdminMarksTests(SchoolAdminMixin, MarksTestCase):
    def test_a_school_admin_enters_marks(self) -> None:
        response = self.submit(client=self.school_admin())

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        with tenant_context(self.tenant.id):
            self.assertEqual(
                Marks.objects.alive().filter(exam_subject=self.exam_subject).count(), 3
            )

    def test_a_one_campus_admin_cannot_enter_another_campus_marks(self) -> None:
        far, student = self.far_section()
        admin = self.school_admin(campus=self.campus)

        own = self.submit(client=admin)
        response = self.submit(
            [{"student_id": str(student.pk), "theory_marks": "50.00"}], client=admin, section=far
        )

        self.assertEqual(own.status_code, status.HTTP_200_OK, own.json())
        self.assertEqual(response.status_code, 422, response.json())
        self.assertIn("outside your campus", str(response.json()))

    def test_a_school_admin_imports_a_marks_sheet(self) -> None:
        header = ",".join(services.MARKS_IMPORT_COLUMNS)
        sheet = f"{header}\n{self.students[0].admission_number},60,,,,\n"

        response = self.school_admin().post(
            "/api/v1/marks-imports",
            {
                "exam_subject_id": str(self.exam_subject.pk),
                "file": SimpleUploadedFile("marks.csv", sheet.encode(), content_type="text/csv"),
            },
            format="multipart",
        )

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())

    def test_a_school_admin_still_cannot_approve_results(self) -> None:
        """Whoever enters the marks leaves the approval to the principal (§4)."""
        response = self.school_admin().post(f"/api/v1/exams/{self.exam.pk}:approve-results")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN, response.json())


class SchoolAdminAdmitCardTests(SchoolAdminMixin, AdmitCardTestCase):
    def test_a_school_admin_issues_admit_cards(self) -> None:
        response = self.school_admin().post(f"/api/v1/exams/{self.exam.pk}:issue-admit-cards")

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        with tenant_context(self.tenant.id):
            self.assertEqual(AdmitCard.objects.alive().filter(exam=self.exam).count(), 3)
