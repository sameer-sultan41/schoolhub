"""Tests for the enrollment lifecycle: enroll/change-section/withdraw and the

student-transfer request/approve/reject/complete flow (PR3 of
student-management).
"""

from __future__ import annotations

import re

from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework import status

from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    SectionFactory,
    TenantFactory,
)
from apps.student_management.models import (
    EnrollmentStatus,
    Student,
    StudentEnrollment,
    StudentStatus,
)
from apps.student_management.serializers import (
    EnrollmentHistoryEventSerializer,
    TransferHistoryEventSerializer,
)
from apps.student_management.tests.factories import (
    EmergencyContactFactory,
    GuardianFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    StudentGuardianFactory,
    StudentTransferFactory,
)
from apps.student_management.tests.test_guardians_documents import StudentManagementAPITestCase
from core.audit.services import audit_trail
from core.tenancy.context import tenant_context


class EnrollmentTests(StudentManagementAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.session = AcademicSessionFactory(tenant=self.tenant)
            self.school_class = ClassFactory(tenant=self.tenant)
            self.section = SectionFactory(
                tenant=self.tenant,
                school_class=self.school_class,
                campus=self.campus,
                capacity=1,
            )

    def _satisfy_prerequisites(self) -> None:
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant)
            StudentGuardianFactory(tenant=self.tenant, student=self.student, guardian=guardian)
            EmergencyContactFactory(tenant=self.tenant, student=self.student)

    def _enroll_payload(self, **overrides) -> dict:
        payload = {
            "academic_session_id": str(self.session.pk),
            "class_id": str(self.school_class.pk),
            "section_id": str(self.section.pk),
            "enrollment_date": "2026-04-05",
        }
        payload.update(overrides)
        return payload

    def test_enroll_requires_a_guardian_and_an_emergency_contact(self) -> None:
        self.allow("students.enrollment.enroll")

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}:enroll", self._enroll_payload(), format="json"
        )

        self.assertEqual(
            response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY, response.json()
        )

    def test_enroll_succeeds_once_prerequisites_are_met(self) -> None:
        self.allow("students.enrollment.enroll")
        self._satisfy_prerequisites()

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}:enroll", self._enroll_payload(), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["data"]["status"], "active")

    def test_a_graduate_can_be_enrolled_again_but_no_other_leaver(self) -> None:
        self.allow("students.enrollment.enroll")
        self._satisfy_prerequisites()

        for left_as, code, after in (
            (StudentStatus.WITHDRAWN, 422, StudentStatus.WITHDRAWN),
            (StudentStatus.TRANSFERRED, 422, StudentStatus.TRANSFERRED),
            (StudentStatus.GRADUATED, 201, StudentStatus.ACTIVE),
        ):
            with self.subTest(left_as):
                with tenant_context(self.tenant.id):
                    Student.objects.filter(pk=self.student.pk).update(status=left_as)

                response = self.client.post(
                    f"/api/v1/students/{self.student.pk}:enroll",
                    self._enroll_payload(),
                    format="json",
                )

                self.assertEqual(response.status_code, code, response.json())
                with tenant_context(self.tenant.id):
                    self.student.refresh_from_db()
                self.assertEqual(self.student.status, after)

    def test_enroll_locks_the_student_before_the_section(self) -> None:
        """The order an inter-campus transfer takes them in; the reverse could deadlock with one."""
        self.allow("students.enrollment.enroll")
        self._satisfy_prerequisites()

        with CaptureQueriesContext(connection) as captured:
            response = self.client.post(
                f"/api/v1/students/{self.student.pk}:enroll", self._enroll_payload(), format="json"
            )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        locks = [
            query["sql"] for query in captured if re.search(r"FOR (NO KEY )?UPDATE", query["sql"])
        ]
        locked = [
            table for sql in locks for table in ("students", "sections") if f'FROM "{table}"' in sql
        ]
        self.assertEqual(locked, ["students", "sections"])

    def test_enroll_rejects_a_second_active_enrollment_in_the_same_session(self) -> None:
        self.allow("students.enrollment.enroll")
        self._satisfy_prerequisites()
        with tenant_context(self.tenant.id):
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                school_class=self.school_class,
                section=self.section,
            )
            # A second, roomy section — the (student, session) uniqueness is what
            # this test targets, not the capacity check on the original section.
            other_section = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=self.campus, capacity=5
            )

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}:enroll",
            self._enroll_payload(section_id=str(other_section.pk)),
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())

    def test_enroll_rejects_over_capacity_without_an_override(self) -> None:
        self.allow("students.enrollment.enroll")
        self._satisfy_prerequisites()
        with tenant_context(self.tenant.id):
            other_student = StudentFactory(tenant=self.tenant, campus=self.campus)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=other_student,
                academic_session=self.session,
                school_class=self.school_class,
                section=self.section,
            )

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}:enroll", self._enroll_payload(), format="json"
        )

        self.assertEqual(
            response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY, response.json()
        )

    def test_deleting_a_student_frees_their_seat_and_roll_number(self) -> None:
        self.allow("students.enrollment.enroll", "students.student.view", "students.student.delete")
        self._satisfy_prerequisites()
        with tenant_context(self.tenant.id):
            mistaken = StudentFactory(tenant=self.tenant, campus=self.campus)
            enrollment = StudentEnrollmentFactory(
                tenant=self.tenant,
                student=mistaken,
                academic_session=self.session,
                school_class=self.school_class,
                section=self.section,
                roll_number="7",
            )
            ended = StudentEnrollmentFactory(
                tenant=self.tenant,
                student=mistaken,
                academic_session=AcademicSessionFactory(tenant=self.tenant),
                school_class=self.school_class,
                section=self.section,
                status=EnrollmentStatus.PROMOTED,
            )

        deleted = self.client.delete(f"/api/v1/students/{mistaken.pk}")
        self.assertEqual(deleted.status_code, status.HTTP_204_NO_CONTENT)
        response = self.client.post(
            f"/api/v1/students/{self.student.pk}:enroll",
            self._enroll_payload(roll_number="7"),
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        with tenant_context(self.tenant.id):
            enrollment.refresh_from_db()
            ended.refresh_from_db()
        self.assertIsNotNone(enrollment.deleted_at)
        self.assertEqual(enrollment.updated_by, self.user.pk)
        self.assertIsNone(ended.deleted_at, "a finished year stays as history")
        entry = audit_trail(tenant_id=self.tenant.pk, instance=mistaken, action="delete").get()
        self.assertEqual(entry.after, {"removed_enrollment_ids": [str(enrollment.pk)]})

    def test_enroll_over_capacity_with_override_reason_requires_admin_permission(self) -> None:
        self.allow("students.enrollment.enroll")
        self._satisfy_prerequisites()
        with tenant_context(self.tenant.id):
            other_student = StudentFactory(tenant=self.tenant, campus=self.campus)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=other_student,
                academic_session=self.session,
                school_class=self.school_class,
                section=self.section,
            )

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}:enroll",
            self._enroll_payload(capacity_override_reason="Sibling priority admission"),
            format="json",
        )
        self.assertEqual(
            response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY, response.json()
        )

        self.allow("students.enrollment.enroll", "students.student.update")
        response = self.client.post(
            f"/api/v1/students/{self.student.pk}:enroll",
            self._enroll_payload(capacity_override_reason="Sibling priority admission"),
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_enroll_replays_the_stored_response_for_a_repeated_idempotency_key(self) -> None:
        self.allow("students.enrollment.enroll")
        self._satisfy_prerequisites()

        headers = {"HTTP_IDEMPOTENCY_KEY": "enroll-once"}
        first = self.client.post(
            f"/api/v1/students/{self.student.pk}:enroll",
            self._enroll_payload(),
            format="json",
            **headers,
        )
        second = self.client.post(
            f"/api/v1/students/{self.student.pk}:enroll",
            self._enroll_payload(),
            format="json",
            **headers,
        )

        self.assertEqual(first.status_code, status.HTTP_201_CREATED, first.json())
        self.assertEqual(second.status_code, status.HTTP_201_CREATED, second.json())
        self.assertEqual(first.json()["data"]["id"], second.json()["data"]["id"])
        with tenant_context(self.tenant.id):
            self.assertEqual(
                StudentEnrollment.objects.alive().filter(student=self.student).count(), 1
            )

    def test_change_section_reallocates_to_a_new_section(self) -> None:
        self.allow("students.enrollment.enroll", "students.enrollment.update")
        self._satisfy_prerequisites()
        with tenant_context(self.tenant.id):
            enrollment = StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                school_class=self.school_class,
                section=self.section,
            )
            new_section = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=self.campus, capacity=5
            )

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}:change-section",
            {"section_id": str(new_section.pk)},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["section_id"], str(new_section.pk))
        with tenant_context(self.tenant.id):
            enrollment.refresh_from_db()
        self.assertEqual(enrollment.section_id, new_section.pk)

    def test_withdraw_ends_the_enrollment_and_sets_student_status(self) -> None:
        self.allow("students.student.withdraw", "students.enrollment.enroll")
        self._satisfy_prerequisites()
        with tenant_context(self.tenant.id):
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                school_class=self.school_class,
                section=self.section,
            )

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}:withdraw",
            {"reason": "Family relocation", "effective_date": "2026-06-01"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["status"], "withdrawn")

    def test_history_lists_the_enrollment(self) -> None:
        self.allow("students.enrollment.enroll", "students.student.view")
        self._satisfy_prerequisites()
        with tenant_context(self.tenant.id):
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                school_class=self.school_class,
                section=self.section,
            )

        response = self.client.get(f"/api/v1/students/{self.student.pk}/history")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        events = response.json()["data"]
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["type"], "enrollment")

    def test_history_response_matches_serializer_fields_exactly(self) -> None:
        self.allow(
            "students.enrollment.enroll", "students.transfer.create", "students.student.view"
        )
        self._satisfy_prerequisites()
        with tenant_context(self.tenant.id):
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                school_class=self.school_class,
                section=self.section,
            )
            StudentTransferFactory(
                tenant=self.tenant, student=self.student, from_campus=self.campus
            )

        response = self.client.get(f"/api/v1/students/{self.student.pk}/history")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        events = response.json()["data"]
        self.assertEqual(len(events), 2)
        for event in events:
            if event["type"] == "enrollment":
                self.assertEqual(
                    set(event.keys()), set(EnrollmentHistoryEventSerializer().fields.keys())
                )
            elif event["type"] == "transfer":
                self.assertEqual(
                    set(event.keys()), set(TransferHistoryEventSerializer().fields.keys())
                )
            else:
                self.fail(f"unexpected event type: {event['type']!r}")


class TransferTests(StudentManagementAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.to_campus = CampusFactory(tenant=self.tenant)

    def test_filters_transfers_by_student_id(self) -> None:
        self.allow("students.student.view")
        with tenant_context(self.tenant.id):
            other_student = StudentFactory(tenant=self.tenant, campus=self.campus)
            other_transfer = StudentTransferFactory(
                tenant=self.tenant, student=other_student, from_campus=self.campus
            )
            own_transfer = StudentTransferFactory(
                tenant=self.tenant, student=self.student, from_campus=self.campus
            )

        response = self.client.get(f"/api/v1/student-transfers?student_id={self.student.pk}")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        returned_ids = {row["id"] for row in response.json()["data"]}
        self.assertEqual(returned_ids, {str(own_transfer.pk)})
        self.assertNotIn(str(other_transfer.pk), returned_ids)

    def test_inter_campus_transfer_requires_both_campuses(self) -> None:
        self.allow("students.transfer.create")

        response = self.client.post(
            "/api/v1/student-transfers",
            {
                "student_id": str(self.student.pk),
                "transfer_type": "inter_campus",
                "from_campus_id": str(self.campus.pk),
                "reason": "Relocation",
                "effective_date": "2026-06-01",
            },
            format="json",
        )

        self.assertEqual(
            response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY, response.json()
        )

    def test_the_initiator_cannot_approve_their_own_transfer(self) -> None:
        self.allow("students.transfer.create", "students.transfer.approve")
        with tenant_context(self.tenant.id):
            transfer = StudentTransferFactory(
                tenant=self.tenant,
                student=self.student,
                from_campus=self.campus,
                to_campus=self.to_campus,
                created_by=self.user.pk,
            )

        response = self.client.post(f"/api/v1/student-transfers/{transfer.pk}:approve")

        self.assertEqual(
            response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY, response.json()
        )

    def test_approve_then_complete_reallocates_campus_and_section(self) -> None:
        self.allow("students.transfer.create", "students.transfer.approve")
        with tenant_context(self.tenant.id):
            school_class = ClassFactory(tenant=self.tenant)
            destination_section = SectionFactory(
                tenant=self.tenant, school_class=school_class, campus=self.to_campus, capacity=5
            )
            transfer = StudentTransferFactory(
                tenant=self.tenant,
                student=self.student,
                from_campus=self.campus,
                to_campus=self.to_campus,
                created_by=None,
            )

        approve = self.client.post(f"/api/v1/student-transfers/{transfer.pk}:approve")
        self.assertEqual(approve.status_code, status.HTTP_200_OK, approve.json())

        complete = self.client.post(
            f"/api/v1/student-transfers/{transfer.pk}:complete",
            {"section_id": str(destination_section.pk)},
            format="json",
        )
        self.assertEqual(complete.status_code, status.HTTP_200_OK, complete.json())
        self.assertEqual(complete.json()["data"]["status"], "completed")
        with tenant_context(self.tenant.id):
            self.student.refresh_from_db()
        self.assertEqual(self.student.campus_id, self.to_campus.pk)

    def test_complete_replays_the_stored_response_for_a_repeated_idempotency_key(self) -> None:
        self.allow("students.transfer.create", "students.transfer.approve")
        with tenant_context(self.tenant.id):
            school_class = ClassFactory(tenant=self.tenant)
            destination_section = SectionFactory(
                tenant=self.tenant, school_class=school_class, campus=self.to_campus, capacity=5
            )
            transfer = StudentTransferFactory(
                tenant=self.tenant,
                student=self.student,
                from_campus=self.campus,
                to_campus=self.to_campus,
                created_by=None,
            )
        self.client.post(f"/api/v1/student-transfers/{transfer.pk}:approve")

        headers = {"HTTP_IDEMPOTENCY_KEY": "complete-once"}
        first = self.client.post(
            f"/api/v1/student-transfers/{transfer.pk}:complete",
            {"section_id": str(destination_section.pk)},
            format="json",
            **headers,
        )
        second = self.client.post(
            f"/api/v1/student-transfers/{transfer.pk}:complete",
            {"section_id": str(destination_section.pk)},
            format="json",
            **headers,
        )

        self.assertEqual(first.status_code, status.HTTP_200_OK, first.json())
        # Without idempotency wired up, this replay would instead re-run
        # complete_transfer against an already-completed transfer and get back a
        # 409 Conflict ("Transfer must be approved...") rather than the same 200.
        self.assertEqual(second.status_code, status.HTTP_200_OK, second.json())
        self.assertEqual(first.json()["data"], second.json()["data"])

    def test_completing_a_transfer_for_a_no_longer_active_student_is_rejected(self) -> None:
        self.allow("students.transfer.create", "students.transfer.approve")
        with tenant_context(self.tenant.id):
            school_class = ClassFactory(tenant=self.tenant)
            destination_section = SectionFactory(
                tenant=self.tenant, school_class=school_class, campus=self.to_campus, capacity=5
            )
            transfer = StudentTransferFactory(
                tenant=self.tenant,
                student=self.student,
                from_campus=self.campus,
                to_campus=self.to_campus,
                created_by=None,
            )

        approve = self.client.post(f"/api/v1/student-transfers/{transfer.pk}:approve")
        self.assertEqual(approve.status_code, status.HTTP_200_OK, approve.json())

        with tenant_context(self.tenant.id):
            # Simulates the student being withdrawn through a separate action in the
            # gap between approval and completion.
            self.student.status = StudentStatus.WITHDRAWN
            self.student.save(update_fields=["status"])

        complete = self.client.post(
            f"/api/v1/student-transfers/{transfer.pk}:complete",
            {"section_id": str(destination_section.pk)},
            format="json",
        )

        self.assertEqual(
            complete.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY, complete.json()
        )
        with tenant_context(self.tenant.id):
            self.student.refresh_from_db()
        self.assertEqual(self.student.status, StudentStatus.WITHDRAWN)
        self.assertEqual(self.student.campus_id, self.campus.pk)

    def test_complete_with_active_enrollment_reassigns_section_and_moves_campus(self) -> None:
        self.allow("students.transfer.create", "students.transfer.approve")
        with tenant_context(self.tenant.id):
            session = AcademicSessionFactory(tenant=self.tenant)
            school_class = ClassFactory(tenant=self.tenant)
            origin_section = SectionFactory(
                tenant=self.tenant, school_class=school_class, campus=self.campus
            )
            destination_section = SectionFactory(
                tenant=self.tenant, school_class=school_class, campus=self.to_campus, capacity=5
            )
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=session,
                school_class=school_class,
                section=origin_section,
            )
            transfer = StudentTransferFactory(
                tenant=self.tenant,
                student=self.student,
                from_campus=self.campus,
                to_campus=self.to_campus,
                created_by=None,
            )
        approve = self.client.post(f"/api/v1/student-transfers/{transfer.pk}:approve")
        self.assertEqual(approve.status_code, status.HTTP_200_OK, approve.json())

        complete = self.client.post(
            f"/api/v1/student-transfers/{transfer.pk}:complete",
            {"section_id": str(destination_section.pk)},
            format="json",
        )

        self.assertEqual(complete.status_code, status.HTTP_200_OK, complete.json())
        with tenant_context(self.tenant.id):
            self.student.refresh_from_db()
            enrollment = StudentEnrollment.objects.get(student=self.student)
        self.assertEqual(self.student.campus_id, self.to_campus.pk)
        self.assertEqual(enrollment.section_id, destination_section.pk)

    def test_complete_with_active_enrollment_still_requires_a_section(self) -> None:
        self.allow("students.transfer.create", "students.transfer.approve")
        with tenant_context(self.tenant.id):
            session = AcademicSessionFactory(tenant=self.tenant)
            school_class = ClassFactory(tenant=self.tenant)
            origin_section = SectionFactory(
                tenant=self.tenant, school_class=school_class, campus=self.campus
            )
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=session,
                school_class=school_class,
                section=origin_section,
            )
            transfer = StudentTransferFactory(
                tenant=self.tenant,
                student=self.student,
                from_campus=self.campus,
                to_campus=self.to_campus,
                created_by=None,
            )
        self.client.post(f"/api/v1/student-transfers/{transfer.pk}:approve")

        complete = self.client.post(f"/api/v1/student-transfers/{transfer.pk}:complete")

        self.assertEqual(
            complete.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY, complete.json()
        )

    def test_complete_without_active_enrollment_skips_section_and_still_moves_campus(
        self,
    ) -> None:
        # self.student (StudentManagementAPITestCase) has no enrollment at all — the same
        # "completing a transfer before the student was ever enrolled, or after their
        # enrollment ended some other way" case `complete-transfer-dialog.tsx` builds a
        # confirm-only, no-section-picker path for.
        self.allow("students.transfer.create", "students.transfer.approve")
        with tenant_context(self.tenant.id):
            transfer = StudentTransferFactory(
                tenant=self.tenant,
                student=self.student,
                from_campus=self.campus,
                to_campus=self.to_campus,
                created_by=None,
            )
        approve = self.client.post(f"/api/v1/student-transfers/{transfer.pk}:approve")
        self.assertEqual(approve.status_code, status.HTTP_200_OK, approve.json())

        complete = self.client.post(f"/api/v1/student-transfers/{transfer.pk}:complete")

        self.assertEqual(complete.status_code, status.HTTP_200_OK, complete.json())
        with tenant_context(self.tenant.id):
            self.student.refresh_from_db()
        self.assertEqual(self.student.campus_id, self.to_campus.pk)

    def test_complete_before_approval_is_a_conflict(self) -> None:
        self.allow("students.transfer.create")
        with tenant_context(self.tenant.id):
            transfer = StudentTransferFactory(
                tenant=self.tenant,
                student=self.student,
                from_campus=self.campus,
                to_campus=self.to_campus,
            )

        response = self.client.post(f"/api/v1/student-transfers/{transfer.pk}:complete")

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())


class CrossTenantEnrollmentTests(StudentManagementAPITestCase):
    """Extends the cross-tenant matrix to enrollments/transfers (PR3)."""

    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.session = AcademicSessionFactory(tenant=self.tenant)
            self.school_class = ClassFactory(tenant=self.tenant)
            self.section = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=self.campus
            )

    def test_history_for_a_foreign_student_is_404(self) -> None:
        self.allow("students.student.view")
        other_tenant = TenantFactory()
        with tenant_context(other_tenant.id):
            foreign_campus = CampusFactory(tenant=other_tenant)
            foreign_student = StudentFactory(tenant=other_tenant, campus=foreign_campus)

        response = self.client.get(f"/api/v1/students/{foreign_student.pk}/history")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_a_transfer_for_a_foreign_student_is_404(self) -> None:
        self.allow("students.student.view")
        other_tenant = TenantFactory()
        with tenant_context(other_tenant.id):
            foreign_campus = CampusFactory(tenant=other_tenant)
            foreign_student = StudentFactory(tenant=other_tenant, campus=foreign_campus)
            foreign_transfer = StudentTransferFactory(
                tenant=other_tenant, student=foreign_student, from_campus=foreign_campus
            )

        response = self.client.get(f"/api/v1/student-transfers/{foreign_transfer.pk}")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_transfer_list_filtered_by_foreign_student_id_returns_empty(self) -> None:
        self.allow("students.student.view")
        other_tenant = TenantFactory()
        with tenant_context(other_tenant.id):
            foreign_campus = CampusFactory(tenant=other_tenant)
            foreign_student = StudentFactory(tenant=other_tenant, campus=foreign_campus)
            StudentTransferFactory(
                tenant=other_tenant, student=foreign_student, from_campus=foreign_campus
            )

        response = self.client.get(f"/api/v1/student-transfers?student_id={foreign_student.pk}")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"], [])
