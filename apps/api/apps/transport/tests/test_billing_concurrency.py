"""An invoice run and a change to a ride at the same moment, each on its own connection."""

from __future__ import annotations

import uuid
from decimal import Decimal

from apps.fees_finance.models import (
    FeeHeadCategory,
    FeeInvoice,
    FeeStructureStatus,
    StudentCharge,
)
from apps.fees_finance.services import generate_invoices, invoice_student_charges
from apps.fees_finance.tests.factories import (
    FeeScheduleFactory,
    FeeStructureFactory,
    LedgerAccountFactory,
)
from apps.student_management.models import Student, StudentEnrollment
from apps.student_management.services import withdraw_student
from apps.transport.assignments.services import decide_assignment, delete_assignment
from apps.transport.models import AssignmentStatus, Route, StudentTransportAssignment
from apps.transport.tests.factories import FeeHeadFactory, enable_feature
from apps.transport.tests.test_concurrency import RaceTestCase, any_campus
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_atomic
from core.tenancy.models import TenantSettings


class BillingRaceTestCase(RaceTestCase):
    """A school that bills transport, with one enrolled student and a fee structure."""

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            for feature in ("module.transport", "module.fees_finance"):
                enable_feature(self.tenant, feature)
            account = LedgerAccountFactory(tenant=self.tenant, code="4200")
            bus, tuition = (
                FeeHeadFactory(tenant=self.tenant, ledger_account=account, category=category)
                for category in (FeeHeadCategory.TRANSPORT, FeeHeadCategory.TUITION)
            )
            TenantSettings.objects.update_or_create(
                tenant=self.tenant, defaults={"transport": {"fee_head_id": str(bus.pk)}}
            )
            Route.objects.filter(pk=self.route.pk).update(default_fee_amount=Decimal("3000.00"))
            self.structure = FeeStructureFactory(
                tenant=self.tenant,
                academic_session=self.session,
                status=FeeStructureStatus.ACTIVE,
            )
            FeeScheduleFactory(tenant=self.tenant, fee_structure=self.structure, fee_head=tuition)
        self.rider = self.student()
        with tenant_atomic(self.tenant.id):
            # From the first day, so this month's tuition is never prorated to nothing.
            StudentEnrollment.objects.filter(student=self.rider).update(
                enrollment_date=self.session.start_date
            )

    def generate(self) -> dict:
        return generate_invoices(
            structure=self.structure,
            period_start=self.today,
            actor_id=self.user.pk,
            tenant_id=self.tenant.pk,
        )

    def stored_ride(self, student: Student, **fields) -> StudentTransportAssignment:
        with tenant_atomic(self.tenant.id):
            return StudentTransportAssignment.objects.create(
                **{
                    "tenant": self.tenant,
                    "student": student,
                    "route": self.route,
                    "pickup_stop": self.stop,
                    "academic_session": self.session,
                    "start_date": self.session.start_date,
                    **fields,
                }
            )

    def assert_newer_than_the_invoice(self, ride: StudentTransportAssignment) -> None:
        with tenant_atomic(self.tenant.id):
            invoice = FeeInvoice.objects.get(student=self.rider)
            self.assertFalse(StudentCharge.objects.exists())
        self.assertGreater(ride.activated_at, invoice.created_at)


class RunRaceTests(BillingRaceTestCase):
    def test_delete_waits_for_run_then_refuses(self) -> None:
        ride = self.stored_ride(self.rider)

        outcome = self.race(
            self.generate,
            lambda: delete_assignment(
                assignment=ride, actor_id=self.user.pk, assert_reach=any_campus
            ),
        )

        self.assertIsInstance(outcome, DomainRuleViolation)
        self.assertEqual(self.ride_count(), 1)

    def test_a_ride_assigned_during_a_run_can_be_caught_up(self) -> None:
        ride = self.race(self.generate, self.assign(self.rider))

        self.assertIsInstance(ride, StudentTransportAssignment)
        self.assert_newer_than_the_invoice(ride)

    def test_a_ride_approved_during_a_run_can_be_caught_up(self) -> None:
        asked = self.stored_ride(
            self.rider, status=AssignmentStatus.PENDING, created_by=uuid.uuid4()
        )

        ride = self.race(
            self.generate,
            lambda: decide_assignment(
                assignment=asked,
                approve=True,
                note="",
                actor_id=self.user.pk,
                assert_reach=any_campus,
            ),
        )

        self.assertIsInstance(ride, StudentTransportAssignment)
        self.assert_newer_than_the_invoice(ride)

    def test_a_run_waits_for_an_exit_and_leaves_the_student_to_bill_now(self) -> None:
        self.stored_ride(self.rider)

        outcome = self.race(
            lambda: withdraw_student(
                student=self.rider,
                reason="Relocating",
                effective_date=self.today,
                actor_id=self.user.pk,
            ),
            self.generate,
        )

        self.assertEqual(outcome["issued"], 0)
        with tenant_atomic(self.tenant.id):
            self.assertFalse(FeeInvoice.objects.exists())
            invoice_student_charges(
                student_id=self.rider.pk,
                session_id=self.session.pk,
                through=self.today,
                actor_id=self.user.pk,
            )
            charge = StudentCharge.objects.get()
        self.assertEqual(charge.period_end, self.today)
