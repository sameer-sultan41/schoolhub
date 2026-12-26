"""The registry other modules use when a staff member leaves (ADR-0013, ADR-0045)."""

from __future__ import annotations

import datetime
from unittest import mock

from rest_framework.exceptions import NotFound

from apps.school_organization.tests.factories import CampusFactory, UserFactory, grant
from apps.staff_management import exit_hooks
from apps.staff_management.models import Staff
from apps.staff_management.staff.services.exit import exit_staff, lock_staff_for_delete
from apps.staff_management.staff.viewset import StaffViewSet
from apps.staff_management.tests.base import StaffManagementAPITestCase
from apps.staff_management.tests.factories import StaffFactory
from core.api.exceptions import Conflict, DomainRuleViolation
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class StaffExitHookTests(StaffManagementAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        # Empty for the test, and put back after it: the real registrations are process-wide.
        registry = mock.patch.multiple(exit_hooks, _clearance_checks=[], _exit_handlers=[])
        registry.start()
        self.addCleanup(registry.stop)
        self.account = UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            self.staff = StaffFactory(
                tenant=self.tenant, campus=self.campus, user_id=self.account.pk
            )

    def exit(self, staff: Staff) -> Staff:
        return exit_staff(
            staff=staff,
            exit_date=datetime.date(2026, 6, 30),
            exit_reason="Relocating",
            actor_id=self.user.pk,
        )

    def test_check_registered_twice_blocks_an_exit_once(self) -> None:
        check = mock.Mock(return_value=["2 laptops not returned."])
        exit_hooks.register_clearance_check(check)
        exit_hooks.register_clearance_check(check)

        with tenant_context(self.tenant.id), self.assertRaises(DomainRuleViolation) as refusal:
            self.exit(self.staff)

        self.assertEqual(str(refusal.exception.detail["non_field"]), "2 laptops not returned.")
        check.assert_called_once_with(self.staff)

    def test_registered_check_refuses_a_delete(self) -> None:
        self.allow("staff.staff.delete", "staff.staff.view")
        handler = mock.Mock()
        exit_hooks.register_clearance_check(lambda staff: ["2 laptops not returned."])
        exit_hooks.register_exit_handler(handler)

        response = self.client.delete(f"/api/v1/staff/{self.staff.pk}")

        self.assertEqual(response.status_code, 409, response.content)
        self.assertIn("2 laptops not returned.", response.content.decode())
        handler.assert_not_called()

    def test_delete_of_staff_moved_out_of_reach_meanwhile_is_404(self) -> None:
        grant(
            self.user,
            "staff.staff.delete",
            "staff.staff.view",
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        delete = StaffViewSet.perform_destroy

        def move_then_delete(view: StaffViewSet, instance: Staff) -> None:
            Staff.objects.filter(pk=instance.pk).update(campus=other_campus)
            delete(view, instance)

        with mock.patch.object(StaffViewSet, "perform_destroy", move_then_delete):
            response = self.client.delete(f"/api/v1/staff/{self.staff.pk}")

        self.assertEqual(response.status_code, 404, response.content)

    def test_handler_registered_twice_runs_once_with_the_account_and_actor(self) -> None:
        handler = mock.Mock()
        exit_hooks.register_exit_handler(handler)
        exit_hooks.register_exit_handler(handler)

        with tenant_context(self.tenant.id):
            self.exit(self.staff)

        handler.assert_called_once_with(user_id=self.account.pk, actor_id=self.user.pk)

    def test_no_handler_runs_for_staff_without_an_account(self) -> None:
        handler = mock.Mock()
        exit_hooks.register_exit_handler(handler)

        with tenant_context(self.tenant.id):
            self.exit(StaffFactory(tenant=self.tenant, campus=self.campus, user_id=None))

        handler.assert_not_called()

    def test_second_exit_from_a_stale_instance_is_a_conflict(self) -> None:
        with tenant_context(self.tenant.id):
            stale = Staff.objects.get(pk=self.staff.pk)
            self.exit(self.staff)

            with self.assertRaises(Conflict):
                self.exit(stale)

    def test_staff_deleted_by_another_request_is_not_found(self) -> None:
        self.allow("staff.staff.delete", "staff.staff.view")
        with tenant_context(self.tenant.id):
            stale = Staff.objects.get(pk=self.staff.pk)
        self.assertEqual(self.client.delete(f"/api/v1/staff/{self.staff.pk}").status_code, 204)

        with tenant_context(self.tenant.id):
            with self.assertRaises(NotFound):
                lock_staff_for_delete(stale)
            with self.assertRaises(NotFound):
                self.exit(stale)
