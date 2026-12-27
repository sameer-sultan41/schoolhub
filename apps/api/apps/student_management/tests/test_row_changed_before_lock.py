"""A student row another request changes after the view loads it and before it locks it."""

from __future__ import annotations

from collections.abc import Callable
from unittest import mock

from apps.school_organization.tests.factories import CampusFactory, grant
from apps.student_management.models import Student
from apps.student_management.services import lock_loaded_student
from apps.student_management.tests.base import StudentManagementAPITestCase
from apps.student_management.tests.factories import StudentFactory
from apps.student_management.views import StudentViewSet
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VIEW = "students.student.view"
WITHDRAW = "students.student.withdraw"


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
        def change_then_execute(*, execute, **_):
            change()
            return execute()

        with mock.patch("apps.student_management.views.replay_or_execute", change_then_execute):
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
