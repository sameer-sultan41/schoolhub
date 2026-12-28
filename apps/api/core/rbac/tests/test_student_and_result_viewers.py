"""Who holds `students.student.view` and `exams.result.view` by default (ADR-0074)."""

from __future__ import annotations

from importlib import import_module

from django.db import connection
from django.db.migrations.loader import MigrationLoader
from django.test import SimpleTestCase, TestCase

from apps.school_organization.tests.factories import TenantFactory, UserFactory
from core.rbac.models import Permission, RecordScope, Role, RolePermission, User, UserRole
from core.rbac.permissions import effective_permission_keys
from core.rbac.registry import registry
from core.rbac.seeding import ensure_role_with_permissions

STUDENT_VIEW = "students.student.view"
RESULT_VIEW = "exams.result.view"

EXAM_ROLES = {
    "school_owner",
    "school_admin",
    "principal",
    "vice_principal",
    "teacher",
    "class_teacher",
    "exam_staff",
}
PORTAL = {"student", "guardian"}

withdraw_grants = import_module(
    "core.rbac.migrations.0008_narrow_student_and_result_viewers"
).withdraw_grants


class DefaultViewerTests(SimpleTestCase):
    def default_roles(self, key: str) -> set[str]:
        (spec,) = [spec for spec in registry.all() if spec.key == key]
        return set(spec.default_roles)

    def test_drivers_and_store_keepers_do_not_read_student_records(self) -> None:
        others = {
            "accountant",
            "finance_staff",
            "hr_staff",
            "reception",
            "admission_staff",
            "librarian",
            "transport_manager",
            "it_admin",
        }

        self.assertEqual(self.default_roles(STUDENT_VIEW), EXAM_ROLES | others | PORTAL)

    def test_only_teaching_exam_and_leadership_roles_read_results(self) -> None:
        self.assertEqual(self.default_roles(RESULT_VIEW), EXAM_ROLES | PORTAL)


class WithdrawGrantsMigrationTests(TestCase):
    def setUp(self) -> None:
        self.tenant = TenantFactory()

    def holder(self, role: Role) -> User:
        user = UserFactory(tenant=self.tenant)
        UserRole.objects.create(user=user, role=role, tenant=self.tenant, scope=RecordScope.ALL)
        return user

    def shared_role(self, slug: str) -> Role:
        """The default role as an older release left it: holding both keys."""
        role = Role.objects.get(tenant=None, slug=slug, deleted_at__isnull=True)
        for permission in Permission.objects.filter(key__in=(STUDENT_VIEW, RESULT_VIEW)):
            RolePermission.objects.get_or_create(role=role, permission=permission)
        return role

    def withdraw(self) -> None:
        # The models a real run gets. The live ones would evict the caches through their signals.
        state = MigrationLoader(connection).project_state(("rbac", "0007_portal_roles_own_scope"))
        withdraw_grants(state.apps, None)

    def read_keys(self, user: User) -> set[str]:
        return {STUDENT_VIEW, RESULT_VIEW} & effective_permission_keys(user)

    def test_each_shared_role_keeps_only_what_it_needs_at_once(self) -> None:
        expected = {
            "transport_staff": set(),
            "store_keeper": set(),
            "accountant": {STUDENT_VIEW},
            "teacher": {STUDENT_VIEW, RESULT_VIEW},
        }
        holders = {slug: self.holder(self.shared_role(slug)) for slug in expected}
        for user in holders.values():
            # Also fills the cache, which the migration has to drop.
            self.assertEqual(self.read_keys(user), {STUDENT_VIEW, RESULT_VIEW})

        self.withdraw()

        self.assertEqual({slug: self.read_keys(user) for slug, user in holders.items()}, expected)

    def test_a_schools_own_role_keeps_its_keys(self) -> None:
        own = ensure_role_with_permissions(
            self.tenant, "transport_staff", "Transport Staff", [STUDENT_VIEW, RESULT_VIEW]
        )
        user = self.holder(own)

        self.withdraw()

        self.assertEqual(self.read_keys(user), {STUDENT_VIEW, RESULT_VIEW})
