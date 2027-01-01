"""A row another request changes after the view loads it and before it locks the student."""

from __future__ import annotations

import re
from collections.abc import Callable
from datetime import date
from unittest import mock

from django.db import connection
from django.test import TransactionTestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    SectionFactory,
    TenantFactory,
    UserFactory,
    grant,
)
from apps.student_management.models import (
    Student,
    StudentEnrollment,
    StudentTransfer,
    TransferStatus,
)
from apps.student_management.services import (
    approve_transfer,
    lock_loaded_student,
    reject_transfer,
    withdraw_student,
)
from apps.student_management.tests.base import StudentManagementAPITestCase
from apps.student_management.tests.factories import (
    StudentEnrollmentFactory,
    StudentFactory,
    StudentTransferFactory,
)
from apps.student_management.views import StudentViewSet
from core.api.exceptions import Conflict
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_atomic, tenant_context
from core.tenancy.tests.concurrency import RaceMixin

VIEW = "students.student.view"
WITHDRAW = "students.student.withdraw"
CHANGE_SECTION = "students.enrollment.update"
DECIDE_TRANSFER = "students.transfer.approve"
COMPLETE_TRANSFER = "students.transfer.create"


def execute_after(change: Callable[[], object]):
    """Run `change` once the view has loaded its row, before the action itself."""

    def change_then_execute(*, execute, **_):
        change()
        return execute()

    return mock.patch("apps.student_management.views.replay_or_execute", change_then_execute)


class RowChangedBeforeLockTests(StudentManagementAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.other_campus = CampusFactory(tenant=self.tenant)
            self.student = StudentFactory(tenant=self.tenant, campus=self.campus, last_name="Old")

    def change(self, **fields: object) -> None:
        Student.objects.filter(pk=self.student.pk).update(**fields)

    def allow_on_campus(self, *keys: str) -> None:
        grant(self.user, *keys, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

    def withdraw(self, **body: object):
        return self.client.post(
            f"/api/v1/students/{self.student.pk}:withdraw",
            {"reason": "Family relocation", "effective_date": "2026-06-01", **body},
            format="json",
        )

    def withdraw_after(self, change: Callable[[], None]):
        with execute_after(change):
            return self.withdraw()

    def test_withdrawal_audits_the_row_as_it_was_when_locked(self) -> None:
        self.allow(WITHDRAW, VIEW)

        response = self.withdraw_after(lambda: self.change(last_name="New"))

        self.assertEqual(response.status_code, 200, response.content)
        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(resource_id=self.student.pk, action="withdraw")
        self.assertEqual(entry.before["last_name"], "New")
        self.assertEqual(entry.before["status"], "active")

    def test_withdrawal_of_a_student_moved_out_of_reach_is_404(self) -> None:
        self.allow_on_campus(WITHDRAW, VIEW)

        response = self.withdraw_after(lambda: self.change(campus=self.other_campus))

        self.assertEqual(response.status_code, 404, response.content)

    def test_waiver_needs_the_approve_key_on_the_campus_moved_to(self) -> None:
        """The key is checked after the lock, so a move committed while waiting for it counts."""
        self.allow(WITHDRAW, VIEW)
        self.allow_on_campus("students.withdrawal.approve")

        def move_then_lock(student: Student) -> None:
            self.change(campus=self.other_campus)
            lock_loaded_student(student)

        with (
            mock.patch("apps.student_management.views.lock_loaded_student", move_then_lock),
            mock.patch(
                "apps.student_management.services.clearance_blockers",
                return_value=["Outstanding fee dues"],
            ),
        ):
            response = self.withdraw(waive_clearance=True)

        self.assertEqual(response.status_code, 422, response.content)
        self.assertIn("waive_clearance", response.content.decode())

    def test_delete_of_a_student_moved_out_of_reach_is_404(self) -> None:
        self.allow_on_campus("students.student.delete", VIEW)
        delete = StudentViewSet.perform_destroy

        def move_then_delete(view: StudentViewSet, instance: Student) -> None:
            self.change(campus=self.other_campus)
            delete(view, instance)

        with mock.patch.object(StudentViewSet, "perform_destroy", move_then_delete):
            response = self.client.delete(f"/api/v1/students/{self.student.pk}")

        self.assertEqual(response.status_code, 404, response.content)


class SectionChangedBeforeLockTests(StudentManagementAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.student = StudentFactory(tenant=self.tenant, campus=self.campus)
            school_class = ClassFactory(tenant=self.tenant)
            self.old, self.between, self.wanted = (
                SectionFactory(tenant=self.tenant, school_class=school_class, campus=self.campus)
                for _ in range(3)
            )
            self.enrollment = StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=AcademicSessionFactory(tenant=self.tenant),
                school_class=school_class,
                section=self.old,
            )

    def change_section(self):
        return self.client.post(
            f"/api/v1/students/{self.student.pk}:change-section",
            {"section_id": str(self.wanted.pk)},
            format="json",
        )

    def test_locks_the_student_before_the_section(self) -> None:
        """The order enrollment and a transfer take them in; the reverse could deadlock."""
        self.allow(CHANGE_SECTION, VIEW)

        with CaptureQueriesContext(connection) as captured:
            response = self.change_section()

        self.assertEqual(response.status_code, 200, response.content)
        locks = [
            query["sql"] for query in captured if re.search(r"FOR (NO KEY )?UPDATE", query["sql"])
        ]
        locked = [
            table for sql in locks for table in ("students", "sections") if f'FROM "{table}"' in sql
        ]
        self.assertEqual(locked, ["students", "sections"])

    def test_audits_the_section_held_when_locked(self) -> None:
        self.allow(CHANGE_SECTION, VIEW)

        def move_first() -> None:
            StudentEnrollment.objects.filter(pk=self.enrollment.pk).update(section=self.between)

        with execute_after(move_first):
            response = self.change_section()

        self.assertEqual(response.status_code, 200, response.content)
        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(resource_id=self.enrollment.pk, action="change-section")
        self.assertEqual(entry.before["section_id"], str(self.between.pk))
        self.assertEqual(entry.after["section_id"], str(self.wanted.pk))

    def test_a_student_just_withdrawn_is_404(self) -> None:
        self.allow(CHANGE_SECTION, VIEW)

        def withdraw_first() -> None:
            withdraw_student(
                student=Student.objects.get(pk=self.student.pk),
                reason="Family relocation",
                effective_date=date(2026, 6, 1),
                actor_id=self.user.pk,
            )

        with execute_after(withdraw_first):
            response = self.change_section()

        self.assertEqual(response.status_code, 404, response.content)

    def test_a_student_moved_out_of_reach_is_404(self) -> None:
        grant(self.user, CHANGE_SECTION, VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)

        def move_first() -> None:
            Student.objects.filter(pk=self.student.pk).update(campus=other_campus)

        with execute_after(move_first):
            response = self.change_section()

        self.assertEqual(response.status_code, 404, response.content)


class TransferChangedBeforeLockTests(StudentManagementAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.colleague = UserFactory(tenant=self.tenant)
            self.student = StudentFactory(tenant=self.tenant, campus=self.campus)
            self.transfer = StudentTransferFactory(
                tenant=self.tenant,
                student=self.student,
                from_campus=self.campus,
                to_campus=CampusFactory(tenant=self.tenant),
            )
        self.allow(DECIDE_TRANSFER, COMPLETE_TRANSFER, VIEW)

    def act(self, action: str):
        return self.client.post(
            f"/api/v1/student-transfers/{self.transfer.pk}:{action}", {}, format="json"
        )

    def approve_first(self) -> None:
        approve_transfer(
            transfer=StudentTransfer.objects.get(pk=self.transfer.pk), actor_id=self.colleague.pk
        )

    def test_completion_audits_the_approval_it_waited_for(self) -> None:
        with execute_after(self.approve_first):
            response = self.act("complete")

        self.assertEqual(response.status_code, 200, response.content)
        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(resource_id=self.transfer.pk, action="complete")
        self.assertEqual(entry.before["status"], "approved")
        self.assertEqual(entry.before["decided_by"], str(self.colleague.pk))

    def test_a_refused_second_decision_names_the_first(self) -> None:
        with execute_after(self.approve_first):
            response = self.act("reject")

        self.assertEqual(response.status_code, 409, response.content)
        self.assertIn("already approved", response.content.decode())

    def test_acting_on_a_deleted_students_transfer_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            Student.objects.filter(pk=self.student.pk).update(deleted_at=timezone.now())

        for action in ("approve", "reject", "complete"):
            with self.subTest(action=action):
                self.assertEqual(self.act(action).status_code, 404)


class TransferDecisionRaceTests(RaceMixin, TransactionTestCase):
    """Two people decide at once: the second waits for the first, then is refused."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            self.first, self.second = (UserFactory(tenant=self.tenant) for _ in range(2))
            campus = CampusFactory(tenant=self.tenant)
            self.transfer = StudentTransferFactory(
                tenant=self.tenant,
                student=StudentFactory(tenant=self.tenant, campus=campus),
                from_campus=campus,
                to_campus=CampusFactory(tenant=self.tenant),
            )

    def decide(self, decision: Callable[..., StudentTransfer], actor) -> StudentTransfer:
        return decision(
            transfer=StudentTransfer.objects.get(pk=self.transfer.pk), actor_id=actor.pk
        )

    def assert_first_stands(self, first, second, status: str) -> None:
        refusal = self.race(
            lambda: self.decide(first, self.first), lambda: self.decide(second, self.second)
        )

        self.assertIsInstance(refusal, Conflict)
        with tenant_atomic(self.tenant.id):
            self.transfer.refresh_from_db()
        self.assertEqual(self.transfer.status, status)
        self.assertEqual(self.transfer.decided_by, self.first.pk)

    def test_a_rejection_does_not_replace_an_approval(self) -> None:
        self.assert_first_stands(approve_transfer, reject_transfer, TransferStatus.APPROVED)

    def test_an_approval_does_not_replace_a_rejection(self) -> None:
        self.assert_first_stands(reject_transfer, approve_transfer, TransferStatus.REJECTED)
