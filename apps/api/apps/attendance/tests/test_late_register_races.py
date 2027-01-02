"""Two people acting on one late register at the same moment, each on their own connection."""

from __future__ import annotations

import datetime

from django.test import TransactionTestCase

from apps.attendance import late_registers
from apps.attendance.models import (
    AttendanceStatus,
    CorrectionStatus,
    LateRegister,
    StudentAttendance,
)
from apps.attendance.tests.base import SESSION_WINDOW
from apps.attendance.tests.factories import (
    MARKING_DATE,
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    SectionFactory,
    StudentAttendanceFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    TenantFactory,
    UserFactory,
    open_all_week,
)
from core.api.exceptions import Conflict
from core.tenancy.context import tenant_atomic
from core.tenancy.tests.concurrency import RaceMixin

YESTERDAY = MARKING_DATE - datetime.timedelta(days=1)


class LateRegisterRaceTests(RaceMixin, TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.sender, self.reviewer = UserFactory.create_batch(2, tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            open_all_week(self.tenant)
            campus = CampusFactory(tenant=self.tenant)
            self.session = AcademicSessionFactory(
                tenant=self.tenant, is_current=True, **SESSION_WINDOW
            )
            school_class = ClassFactory(tenant=self.tenant, level=6)
            self.section = SectionFactory(
                tenant=self.tenant, school_class=school_class, campus=campus
            )
            self.student = StudentFactory(tenant=self.tenant, campus=campus)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                school_class=school_class,
                section=self.section,
            )

    def send(self) -> LateRegister:
        return late_registers.request_late_register(
            section=self.section,
            session=self.session,
            on_date=YESTERDAY,
            period=None,
            entries=[{"student_id": self.student.pk, "status": AttendanceStatus.PRESENT}],
            reason="The class teacher was away.",
            actor_id=self.sender.pk,
        )

    def waiting(self) -> LateRegister:
        with tenant_atomic(self.tenant.id):
            return self.send()

    def approve(self, late_register: LateRegister):
        return lambda: late_registers.decide_late_register(
            late_register=late_register, approve=True, reviewer_id=self.reviewer.pk
        )

    def stored(self) -> tuple[list[str], int]:
        """Every request's status, and how many marks were saved."""
        with tenant_atomic(self.tenant.id):
            return (
                list(LateRegister.objects.values_list("status", flat=True)),
                StudentAttendance.objects.alive().count(),
            )

    def test_two_sends_keep_one_request(self) -> None:
        outcome = self.race(self.send, self.send)

        self.assertIsInstance(outcome, Conflict)
        self.assertEqual(self.stored(), ([CorrectionStatus.PENDING], 0))

    def test_two_approvals_save_the_marks_once(self) -> None:
        late_register = self.waiting()

        outcome = self.race(self.approve(late_register), self.approve(late_register))

        self.assertIsInstance(outcome, Conflict)
        self.assertEqual(self.stored(), ([CorrectionStatus.APPROVED], 1))

    def test_an_approval_waits_for_a_withdrawal_and_saves_nothing(self) -> None:
        late_register = self.waiting()

        outcome = self.race(
            lambda: late_registers.cancel_late_register(
                late_register=late_register, actor_id=self.sender.pk
            ),
            self.approve(late_register),
        )

        self.assertIsInstance(outcome, Conflict)
        self.assertEqual(self.stored(), ([CorrectionStatus.CANCELLED], 0))

    def test_an_approval_never_overwrites_a_row_written_meanwhile(self) -> None:
        late_register = self.waiting()

        def write_row() -> None:
            StudentAttendanceFactory(
                tenant=self.tenant,
                student=self.student,
                section=self.section,
                academic_session=self.session,
                attendance_date=YESTERDAY,
                status=AttendanceStatus.ABSENT,
                marked_by=self.sender.pk,
            )

        outcome = self.race(write_row, self.approve(late_register))

        self.assertIsInstance(outcome, Conflict)
        self.assertEqual(self.stored(), ([CorrectionStatus.PENDING], 1))
