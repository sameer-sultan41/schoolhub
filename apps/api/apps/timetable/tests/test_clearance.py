"""A staff member with lessons on the published timetable cannot leave.

`module.academics` stays off here, so only the timetable's own check answers.
"""

from __future__ import annotations

import datetime

from apps.school_organization.models import AcademicSession, SessionStatus
from apps.staff_management.models import EmploymentStatus, Staff
from apps.timetable.models import TimetableSlot
from apps.timetable.tests.base import TimetableAPITestCase
from apps.timetable.tests.factories import StaffFactory, disable_feature, enable_feature
from core.tenancy.context import tenant_context

STAFF_URL = "/api/v1/staff"
EXIT = {"exit_date": "2026-06-30", "exit_reason": "Relocating"}


class StaffClearanceTests(TimetableAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.staff")
        self.allow("staff.staff.view", "staff.staff.delete")

    def leave(self):
        return self.client.post(f"{STAFF_URL}/{self.teacher.pk}:exit", EXIT, format="json")

    def employment_status(self) -> str:
        with tenant_context(self.tenant.id):
            return Staff.objects.get(pk=self.teacher.pk).employment_status

    def assert_left(self) -> None:
        response = self.leave()
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.employment_status(), EmploymentStatus.RESIGNED)

    def test_published_lessons_block_the_exit_and_name_their_sections(self) -> None:
        self.publish(self.make_slot())
        self.publish(self.make_slot(period=self.periods[1]))
        self.publish(self.make_slot(section=self.other_section, period=self.periods[2]))

        response = self.leave()

        self.assertEqual(response.status_code, 422, response.content)
        (detail,) = response.json()["error"]["details"]
        first, second = sorted([self.section.name, self.other_section.name])
        grade = self.school_class.name
        self.assertEqual(
            detail["issue"],
            "3 weekly lessons are still in their name on the published timetable, for "
            f"{grade} {first}, {grade} {second}. "
            "Each must be given to another teacher and published first.",
        )
        self.assertEqual(self.employment_status(), EmploymentStatus.ACTIVE)

    def test_drafts_replaced_lessons_and_a_colleagues_do_not_block(self) -> None:
        self.make_slot()
        replaced = self.publish(self.make_slot(period=self.periods[1]))
        with tenant_context(self.tenant.id):
            TimetableSlot.objects.filter(pk=replaced.pk).update(
                effective_to=self.session.start_date + datetime.timedelta(days=7)
            )
            colleague = StaffFactory(tenant=self.tenant, campus=self.campus)
        self.publish(self.make_slot(period=self.periods[2], staff=colleague))

        self.assert_left()

    def test_a_closed_sessions_timetable_does_not_block(self) -> None:
        self.publish(self.make_slot())
        with tenant_context(self.tenant.id):
            AcademicSession.objects.filter(pk=self.session.pk).update(status=SessionStatus.CLOSED)

        self.assert_left()

    def test_exit_is_unaffected_when_the_module_is_off(self) -> None:
        self.publish(self.make_slot())
        disable_feature(self.tenant, "module.timetable")

        self.assert_left()
