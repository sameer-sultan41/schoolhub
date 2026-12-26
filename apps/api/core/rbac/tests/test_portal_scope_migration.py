"""Migration 0007 narrows the portal assignments written before invites set a scope."""

from __future__ import annotations

from importlib import import_module

from django.apps import apps
from django.test import TestCase

from apps.school_organization.tests.factories import TenantFactory, UserFactory, grant
from core.rbac.models import RecordScope, UserRole

narrow_portal_assignments = import_module(
    "core.rbac.migrations.0007_portal_roles_own_scope"
).narrow_portal_assignments


class PortalScopeMigrationTests(TestCase):
    def test_only_student_and_guardian_assignments_are_narrowed(self) -> None:
        tenant = TenantFactory()
        parent, teacher = UserFactory(tenant=tenant), UserFactory(tenant=tenant)
        grant(parent, "students.student.view", is_restricted_principal=True)
        grant(teacher, "students.student.view")

        narrow_portal_assignments(apps, None)

        self.assertEqual(UserRole.objects.get(user=parent).scope, RecordScope.OWN)
        self.assertEqual(UserRole.objects.get(user=teacher).scope, RecordScope.ALL)
