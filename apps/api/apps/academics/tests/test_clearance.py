"""A staff member who still has a teaching allocation cannot leave or be deleted."""

from __future__ import annotations

import datetime

from apps.academics.models import TeacherSubjectAllocation
from apps.academics.tests.base import AcademicsAPITestCase
from apps.academics.tests.factories import (
    StaffFactory,
    SubjectFactory,
    TeacherAllocationFactory,
    enable_feature,
)
from apps.school_organization.models import AcademicSession, SessionStatus
from apps.staff_management.models import EmploymentStatus, Staff
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantFeatureOverride

STAFF_URL = "/api/v1/staff"
EXIT = {"exit_date": "2026-06-30", "exit_reason": "Relocating"}


class StaffClearanceTests(AcademicsAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.staff")
        self.allow("staff.staff.view", "staff.staff.delete")

    def allocate(self, **overrides) -> TeacherSubjectAllocation:
        fields = {
            "tenant": self.tenant,
            "academic_session": self.session,
            "section": self.section,
            "subject": self.subject,
            "staff": self.teacher,
        } | overrides
        with tenant_context(self.tenant.id):
            return TeacherAllocationFactory(**fields)

    def leave(self):
        return self.client.post(f"{STAFF_URL}/{self.teacher.pk}:exit", EXIT, format="json")

    def employment_status(self) -> str:
        with tenant_context(self.tenant.id):
            return Staff.objects.get(pk=self.teacher.pk).employment_status

    def assert_blocked(self, message: str) -> None:
        response = self.leave()
        self.assertEqual(response.status_code, 422, response.content)
        (detail,) = response.json()["error"]["details"]
        self.assertEqual(detail["issue"], message)
        self.assertEqual(self.employment_status(), EmploymentStatus.ACTIVE)

    def assert_left(self) -> None:
        response = self.leave()
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.employment_status(), EmploymentStatus.RESIGNED)

    def place(self) -> str:
        return f"{self.school_class.name} {self.section.name}"

    def test_an_open_allocation_blocks_the_exit_and_is_named(self) -> None:
        self.allocate()

        self.assert_blocked(
            f"1 teaching allocation still open: {self.subject.name} for {self.place()}. "
            "Each must be given to another teacher or ended first."
        )

    def test_only_the_first_five_allocations_are_named(self) -> None:
        for number in range(1, 8):
            with tenant_context(self.tenant.id):
                subject = SubjectFactory(tenant=self.tenant, name=f"Topic {number}")
            self.allocate(subject=subject)

        named = ", ".join(f"Topic {number} for {self.place()}" for number in range(1, 6))
        self.assert_blocked(
            f"7 teaching allocations still open: {named} and 2 more. "
            "Each must be given to another teacher or ended first."
        )

    def test_a_co_teachers_allocation_blocks_too(self) -> None:
        self.allocate(is_primary=False)

        self.assertEqual(self.leave().status_code, 422)

    def test_an_allocation_in_the_next_session_blocks_too(self) -> None:
        self.allocate(academic_session=self.next_session, section=self.next_section)

        self.assertEqual(self.leave().status_code, 422)

    def test_an_allocation_with_an_end_date_is_handed_over(self) -> None:
        self.allocate(effective_to=datetime.date(2026, 6, 30))

        self.assert_left()

    def test_a_closed_session_and_a_colleagues_allocation_do_not_block(self) -> None:
        self.allocate()
        with tenant_context(self.tenant.id):
            AcademicSession.objects.filter(pk=self.session.pk).update(status=SessionStatus.CLOSED)
            colleague = StaffFactory(tenant=self.tenant, campus=self.campus)
        self.allocate(
            academic_session=self.next_session, section=self.next_section, staff=colleague
        )

        self.assert_left()

    def test_exit_is_unaffected_when_the_module_is_off(self) -> None:
        self.allocate()
        with tenant_context(self.tenant.id):
            override = TenantFeatureOverride.objects.get(
                tenant=self.tenant, feature_flag__key="module.academics"
            )
            override.enabled = False
            override.save()

        self.assert_left()

    def test_a_teacher_with_an_open_allocation_cannot_be_deleted(self) -> None:
        self.allocate()

        response = self.client.delete(f"{STAFF_URL}/{self.teacher.pk}")

        self.assertEqual(response.status_code, 409, response.content)
        self.assertIn(self.subject.name, response.content.decode())
        with tenant_context(self.tenant.id):
            self.assertIsNone(Staff.objects.get(pk=self.teacher.pk).deleted_at)
