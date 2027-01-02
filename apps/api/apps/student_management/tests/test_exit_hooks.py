"""The registry other modules use when a student leaves (ADR-0013, ADR-0045)."""

from __future__ import annotations

from datetime import date
from unittest import mock

from rest_framework.exceptions import NotFound

from apps.school_organization.tests.factories import UserFactory
from apps.student_management import exit_hooks
from apps.student_management.models import Student, TransferType
from apps.student_management.services import (
    approve_transfer,
    complete_transfer,
    lock_student_for_delete,
    request_transfer,
    withdraw_student,
)
from apps.student_management.tests.base import StudentManagementAPITestCase
from apps.student_management.tests.factories import StudentFactory
from core.api.exceptions import Conflict, DomainRuleViolation
from core.tenancy.context import tenant_context


class StudentExitHookTests(StudentManagementAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        # Empty for the test, and put back after it: the real registrations are process-wide.
        registry = mock.patch.multiple(exit_hooks, _clearance_checks=[], _exit_handlers=[])
        registry.start()
        self.addCleanup(registry.stop)
        with tenant_context(self.tenant.id):
            self.student = StudentFactory(tenant=self.tenant, campus=self.campus)

    def withdraw(self, student: Student) -> Student:
        return withdraw_student(
            student=student,
            reason="Family relocation",
            effective_date=date(2026, 6, 1),
            actor_id=self.user.pk,
        )

    def stored_copy(self) -> Student:
        """A second instance, as another request would have loaded it."""
        return Student.objects.get(pk=self.student.pk)

    def test_check_registered_twice_blocks_a_withdrawal_once(self) -> None:
        check = mock.Mock(return_value=["2 laptops not returned"])
        exit_hooks.register_clearance_check(check)
        exit_hooks.register_clearance_check(check)

        with tenant_context(self.tenant.id), self.assertRaises(DomainRuleViolation) as refusal:
            self.withdraw(self.student)

        self.assertEqual(
            str(refusal.exception.detail["non_field"]),
            "Cannot withdraw: 2 laptops not returned.",
        )
        check.assert_called_once_with(self.student)

    def test_registered_check_refuses_a_delete(self) -> None:
        self.allow("students.student.delete", "students.student.view")
        handler = mock.Mock()
        exit_hooks.register_clearance_check(lambda student: ["2 laptops not returned"])
        exit_hooks.register_exit_handler(handler)

        response = self.client.delete(f"/api/v1/students/{self.student.pk}")

        self.assertEqual(response.status_code, 409, response.content)
        self.assertIn("2 laptops not returned", response.content.decode())
        handler.assert_not_called()

    def test_handler_registered_twice_runs_once_with_the_leaving_date(self) -> None:
        handler = mock.Mock()
        exit_hooks.register_exit_handler(handler)
        exit_hooks.register_exit_handler(handler)

        with tenant_context(self.tenant.id):
            self.withdraw(self.student)

        handler.assert_called_once_with(
            student_id=self.student.pk, actor_id=self.user.pk, left_on=date(2026, 6, 1)
        )

    def test_second_withdrawal_from_a_stale_instance_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            stale = self.stored_copy()
            self.withdraw(self.student)

            with self.assertRaises(DomainRuleViolation) as refusal:
                self.withdraw(stale)

        self.assertIn("withdrawn", str(refusal.exception.detail["non_field"]))

    def test_second_completion_from_a_stale_transfer_is_refused(self) -> None:
        handler = mock.Mock()
        exit_hooks.register_exit_handler(handler)
        with tenant_context(self.tenant.id):
            transfer = request_transfer(
                student=self.student,
                transfer_type=TransferType.OUTGOING,
                reason="Family relocation.",
                effective_date=date(2026, 6, 1),
                from_campus=self.campus,
                external_school_name="Another School",
                actor_id=UserFactory(tenant=self.tenant).pk,
                tenant_id=self.tenant.id,
            )
            approve_transfer(transfer=transfer, actor_id=self.user.pk)
            stale = type(transfer).objects.get(pk=transfer.pk)
            complete_transfer(transfer=transfer, actor_id=self.user.pk)

            with self.assertRaises(Conflict):
                complete_transfer(transfer=stale, actor_id=self.user.pk)

        handler.assert_called_once_with(
            student_id=self.student.pk, actor_id=self.user.pk, left_on=date(2026, 6, 1)
        )

    def test_student_deleted_by_another_request_is_not_found(self) -> None:
        self.allow("students.student.delete", "students.student.view")
        with tenant_context(self.tenant.id):
            stale = self.stored_copy()
        url = f"/api/v1/students/{self.student.pk}"
        self.assertEqual(self.client.delete(url).status_code, 204)

        with tenant_context(self.tenant.id):
            with self.assertRaises(NotFound):
                lock_student_for_delete(stale)
            with self.assertRaises(NotFound):
                self.withdraw(stale)
