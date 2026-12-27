"""The campus, class, section and session choices other modules' reports use."""

from __future__ import annotations

import datetime

from django.test import TestCase

from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    SectionFactory,
    TenantFactory,
    UserFactory,
    grant,
)
from apps.staff_management.models import EmploymentStatus
from apps.staff_management.tests.factories import StaffFactory
from core.rbac.models import RecordScope, User
from core.reports import options
from core.tenancy.context import tenant_context

KEY = "library.report.view"


class SchoolOptionTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        self.enterContext(tenant_context(self.tenant.id))
        self.north = CampusFactory(tenant=self.tenant, name="North")
        self.south = CampusFactory(tenant=self.tenant, name="South")
        self.grade = ClassFactory(tenant=self.tenant, name="Grade 5", level=5)
        self.staff = StaffFactory(tenant=self.tenant, campus=self.north, user_id=self.user.pk)
        self.north_a = self._section("A", self.north, class_teacher_staff_id=self.staff.pk)
        self.south_b = self._section("B", self.south)

    def _section(self, name: str, campus, **fields):
        return SectionFactory(
            tenant=self.tenant, school_class=self.grade, campus=campus, name=name, **fields
        )

    def _labels(self, name: str, user: User | None = None, search: str = "") -> list[str]:
        found = options.search(
            name, user=user or self.user, permission=KEY, search=search, limit=50
        )
        return [option.label for option in found]

    def test_whole_school_sees_every_section(self) -> None:
        grant(self.user, KEY)
        self.assertEqual(self._labels("section"), ["Grade 5 A (North)", "Grade 5 B (South)"])
        self.assertEqual(self._labels("section", search="5 south"), ["Grade 5 B (South)"])

    def test_campus_scope_sees_its_own_campus_and_sections(self) -> None:
        grant(self.user, KEY, scope=RecordScope.CAMPUS, scope_ref=self.south.pk)
        self.assertEqual(self._labels("campus"), ["South"])
        self.assertEqual(self._labels("section"), ["Grade 5 B (South)"])

    def test_class_teacher_sees_their_own_section(self) -> None:
        grant(self.user, KEY, scope=RecordScope.ASSIGNED)
        self.assertEqual(self._labels("section"), ["Grade 5 A (North)"])

    def test_a_teacher_who_left_sees_no_section(self) -> None:
        grant(self.user, KEY, scope=RecordScope.ASSIGNED)
        self.staff.employment_status = EmploymentStatus.RESIGNED
        self.staff.save(update_fields=["employment_status"])
        self.assertEqual(self._labels("section"), [])

    def _two_sessions(self) -> None:
        AcademicSessionFactory(
            tenant=self.tenant,
            name="Old",
            start_date=datetime.date(2025, 4, 1),
            end_date=datetime.date(2026, 3, 31),
        )
        AcademicSessionFactory(tenant=self.tenant, name="New")

    def test_campus_scope_sees_every_class_and_session(self) -> None:
        self._two_sessions()
        grant(self.user, KEY, scope=RecordScope.CAMPUS, scope_ref=self.south.pk)
        self.assertEqual(self._labels("class"), ["Grade 5"])
        self.assertEqual(self._labels("session"), ["New", "Old"])

    def test_class_teacher_sees_their_sections_classes_and_every_session(self) -> None:
        self._two_sessions()
        other = ClassFactory(tenant=self.tenant, name="Grade 6", level=6)
        SectionFactory(tenant=self.tenant, school_class=other, campus=self.north, name="A")
        grant(self.user, KEY, scope=RecordScope.ASSIGNED)
        self.assertEqual(self._labels("class"), ["Grade 5"])
        self.assertEqual(self._labels("session"), ["New", "Old"])

    def test_a_scope_that_reaches_nothing_sees_nothing(self) -> None:
        self._two_sessions()
        for scope in (RecordScope.CAMPUS, RecordScope.OWN):
            user = UserFactory(tenant=self.tenant)
            grant(user, KEY, scope=scope)  # a campus role with no campus, or `own`
            for name in ("campus", "class", "section", "session"):
                with self.subTest(scope=scope, name=name):
                    self.assertEqual(self._labels(name, user), [])

    def test_nothing_without_the_key(self) -> None:
        stranger = UserFactory(tenant=self.tenant)
        grant(stranger, "library.book.view")
        for name in ("campus", "class", "section", "session"):
            with self.subTest(name):
                self.assertEqual(self._labels(name, stranger), [])

    def test_resolve_uses_the_same_reach(self) -> None:
        grant(self.user, KEY, scope=RecordScope.CAMPUS, scope_ref=self.south.pk)

        def resolve(section):
            return options.resolve("section", user=self.user, permission=KEY, id=section.pk)

        self.assertEqual(
            resolve(self.south_b), options.Option(str(self.south_b.pk), "Grade 5 B (South)")
        )
        self.assertIsNone(resolve(self.north_a))
