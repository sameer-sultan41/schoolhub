"""`own_or_wider_scope`: a user's own rows, plus the rows a manager's key reaches."""

from __future__ import annotations

import uuid

from django.db.models import Q
from django.test import TestCase

from apps.school_organization.models import Section
from apps.school_organization.tests.factories import (
    CampusFactory,
    ClassFactory,
    SectionFactory,
    TenantFactory,
    UserFactory,
    grant,
)
from core.rbac.models import RecordScope
from core.rbac.permissions import AnyOf, own_or_wider_scope
from core.tenancy.context import tenant_context

VIEW = "students.student.view"
MANAGE = "students.student.update"
APPROVE = "students.enrollment.enroll"


class OwnOrWiderScopeTests(TestCase):
    """``mine`` stands for the user's own row; it is on the other campus."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            self.campus, self.other_campus = CampusFactory.create_batch(2, tenant=self.tenant)
            self.school_class = ClassFactory(tenant=self.tenant)
        self.here = self.section(self.campus)
        self.there = self.section(self.other_campus)
        self.mine = self.section(self.other_campus)

    def section(self, campus) -> Section:
        with tenant_context(self.tenant.id):
            return SectionFactory(tenant=self.tenant, school_class=self.school_class, campus=campus)

    def visible(self, *, wider=MANAGE) -> list[uuid.UUID]:
        """Every returned id, repeats included."""
        with tenant_context(self.tenant.id):
            rows = own_or_wider_scope(
                Section.objects.all(), self.user, own=Q(pk=self.mine.pk), wider=wider
            )
            return sorted(row.pk for row in rows)

    def assert_visible(self, *expected: Section, wider=MANAGE) -> None:
        self.assertEqual(self.visible(wider=wider), sorted(row.pk for row in expected))

    def grant_on(self, campus, key: str) -> None:
        grant(self.user, key, scope=RecordScope.CAMPUS, scope_ref=campus.pk)

    def test_without_the_wider_key_only_own_rows_are_visible(self) -> None:
        grant(self.user, VIEW, scope=RecordScope.ALL)

        self.assert_visible(self.mine)

    def test_a_wider_key_on_a_campus_adds_its_rows_to_the_own_ones(self) -> None:
        self.grant_on(self.campus, MANAGE)

        self.assert_visible(self.here, self.mine)

    def test_a_wider_key_held_at_all_shows_every_row(self) -> None:
        grant(self.user, MANAGE, scope=RecordScope.ALL)

        self.assert_visible(self.here, self.there, self.mine)

    def test_a_row_reached_in_several_ways_appears_once(self) -> None:
        for key in (MANAGE, APPROVE):
            self.grant_on(self.other_campus, key)

        self.assert_visible(self.there, self.mine, wider=AnyOf(MANAGE, APPROVE))

    def test_each_of_several_wider_keys_adds_its_own_campus(self) -> None:
        self.grant_on(self.campus, MANAGE)
        self.grant_on(self.other_campus, APPROVE)

        self.assert_visible(self.here, self.mine)
        self.assert_visible(self.here, self.there, self.mine, wider=AnyOf(MANAGE, APPROVE))
