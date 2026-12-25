"""Riders billed on the school's normal invoice run (transport.md §20, ADR-0052)."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.fees_finance import charge_sources, services
from apps.fees_finance.models import (
    FeeHeadCategory,
    FeeInvoice,
    LedgerEntry,
    PaymentMethod,
    StudentCharge,
    StudentChargeStatus,
)
from apps.fees_finance.tests.base import SESSION_START
from apps.fees_finance.tests.charge_base import OCT, SEP, InvoiceRunTestCase
from apps.fees_finance.tests.factories import LedgerAccountFactory
from apps.school_organization.models import AcademicSession, Term
from apps.student_management.models import EnrollmentStatus, StudentEnrollment
from apps.transport.assignments.services import decide_assignment, delete_assignment
from apps.transport.charges import raise_transport_charges
from apps.transport.models import AssignmentStatus, Route, RouteStop, StudentTransportAssignment
from apps.transport.tests.factories import (
    FeeHeadFactory,
    RouteFactory,
    RouteStopFactory,
    disable_feature,
    enable_feature,
)
from apps.transport.tests.route_base import locked_tables
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

MONTHLY = Decimal("3000.00")
TUITION = Decimal("1000.00")
JUNE, JULY, AUG = (datetime.date(2026, month, 1) for month in (6, 7, 8))
SEP_END = datetime.date(2026, 9, 30)


def any_campus(campus_id) -> None:
    """These tests are about money, not reach."""


class RiderBillingTestCase(InvoiceRunTestCase):
    """A route at 3000.00 a month and three students, each billed 1000.00 tuition."""

    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.transport")
        with tenant_context(self.tenant.id):
            self.transport_income = LedgerAccountFactory(tenant=self.tenant, code="4200")
            self.transport_head = FeeHeadFactory(
                tenant=self.tenant,
                ledger_account=self.transport_income,
                category=FeeHeadCategory.TRANSPORT,
            )
        self.line = self.route(MONTHLY)
        self.configure()
        self.structure, _, _ = self.active_structure()

    def configure(self, **stored) -> None:
        values = {"fee_head_id": str(self.transport_head.pk), **stored}
        with tenant_context(self.tenant.id):
            TenantSettings.objects.update_or_create(
                tenant=self.tenant, defaults={"transport": values}
            )

    def route(self, fee: Decimal | None) -> Route:
        with tenant_context(self.tenant.id):
            route = RouteFactory(tenant=self.tenant, default_fee_amount=fee)
            RouteStopFactory(tenant=self.tenant, route=route)
            return route

    def reprice(self, fee: Decimal | None) -> None:
        self.change(self.line, default_fee_amount=fee)

    def change(self, row, **fields) -> None:
        with tenant_context(self.tenant.id):
            type(row).objects.filter(pk=row.pk).update(**fields)

    def ride(
        self,
        student=None,
        *,
        route: Route | None = None,
        start: datetime.date = SESSION_START,
        end: datetime.date | None = None,
        **fields,
    ) -> StudentTransportAssignment:
        """A ride that became active just now, whatever dates it covers."""
        route = route or self.line
        with tenant_context(self.tenant.id):
            return StudentTransportAssignment.objects.create(
                **{
                    "tenant": self.tenant,
                    "student": student or self.student,
                    "route": route,
                    "pickup_stop": RouteStop.objects.get(route=route),
                    "academic_session": self.session,
                    "start_date": start,
                    "end_date": end,
                    "status": AssignmentStatus.ENDED if end else AssignmentStatus.ACTIVE,
                    "activated_at": timezone.now(),
                    **fields,
                }
            )

    def end(self, ride: StudentTransportAssignment, on: datetime.date) -> None:
        self.change(ride, end_date=on, status=AssignmentStatus.ENDED)

    def delete(self, ride: StudentTransportAssignment) -> None:
        with tenant_context(self.tenant.id):
            delete_assignment(assignment=ride, actor_id=self.user.pk, assert_reach=any_campus)

    def waive(self, charge: StudentCharge) -> None:
        with tenant_context(self.tenant.id):
            services.waive_student_charge(
                charge=charge, reason="Bus did not run", actor_id=self.user.pk
            )

    def bill_now(self, through: datetime.date, student=None) -> FeeInvoice | None:
        with tenant_context(self.tenant.id):
            return services.invoice_student_charges(
                student_id=(student or self.student).pk,
                session_id=self.session.pk,
                through=through,
                actor_id=self.user.pk,
            )

    def lines_on(self, month: datetime.date) -> dict[datetime.date, Decimal]:
        """The rider's transport lines on one month's invoice: month charged to amount."""
        invoice = self.invoice(period_label=f"{month:%Y-%m}")
        return self.months_billed(fee_invoice=invoice)

    def months_billed(self, **filters) -> dict[datetime.date, Decimal]:
        lines = self.charge_lines(**filters)
        months = {charge.pk: charge.period_start for charge in self.charges()}
        self.assertEqual(len({months[line.source_id] for line in lines}), len(lines))
        return {months[line.source_id]: line.amount for line in lines}


class RiderInvoiceTests(RiderBillingTestCase):
    def test_transport_source_is_registered(self) -> None:
        self.assertIn(raise_transport_charges, charge_sources._charge_sources)

    def test_rider_gets_one_transport_line_non_rider_none(self) -> None:
        ride = self.ride()

        self.generate(self.structure)

        (line,) = self.charge_lines()
        (charge,) = self.charges()
        self.assertEqual(line.fee_invoice_id, self.invoice().pk)
        self.assertEqual((line.source_id, line.amount), (charge.pk, MONTHLY))
        self.assertEqual(line.description, f"Transport: {self.line.name}, September 2026")
        self.assertEqual((charge.source_module, charge.source_reference), ("transport", ride.pk))
        self.assertEqual((charge.unit_amount, charge.amount), (MONTHLY, MONTHLY))
        self.assertEqual((charge.period_start, charge.period_end), (SEP, SEP_END))
        self.assertEqual(charge.status, StudentChargeStatus.INVOICED)
        self.assertEqual(self.invoice(self.students[1]).balance_due, TUITION)

    def test_line_posts_to_transport_heads_income_account(self) -> None:
        self.ride()
        self.generate(self.structure)

        with tenant_context(self.tenant.id):
            payment = services.record_payment(
                invoice=self.invoice(),
                amount=MONTHLY + TUITION,
                method=PaymentMethod.CASH,
                reference_no=None,
                gateway_provider=None,
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
                idempotency_key=None,
            )
            entry = LedgerEntry.objects.get(
                reference_id=payment.pk, ledger_account=self.transport_income
            )

        self.assertEqual(entry.credit, MONTHLY)

    def test_a_part_month_is_charged_by_days_or_in_full(self) -> None:
        self.ride(start=datetime.date(2026, 9, 16))
        self.generate(self.structure)
        self.assertEqual(self.lines_on(SEP), {SEP: Decimal("1500.00")})
        self.cancel(self.invoice())
        self.configure(part_month="full_month")

        self.generate(self.structure)

        self.assertEqual(self.lines_on(SEP), {SEP: MONTHLY})

    def test_the_stops_fee_wins_over_the_routes(self) -> None:
        ride = self.ride()
        self.change(ride.pickup_stop, fee_amount=Decimal("1200.00"))

        self.generate(self.structure)

        self.assertEqual(self.lines_on(SEP), {SEP: Decimal("1200.00")})

    def test_requests_and_deleted_rides_are_not_billed(self) -> None:
        self.ride(status=AssignmentStatus.PENDING, activated_at=None)
        self.ride(self.students[1], status=AssignmentStatus.REJECTED, activated_at=None)
        self.ride(self.students[2], deleted_at=timezone.now())

        self.generate(self.structure)

        self.assertEqual(self.charges(), [])


class TermRunTests(RiderBillingTestCase):
    def test_term_run_bills_each_month_once(self) -> None:
        self.ride(start=datetime.date(2026, 4, 16), end=datetime.date(2026, 6, 10))

        self.generate(self.structure, None, term=self.term)

        self.assertEqual(
            self.months_billed(),
            {
                datetime.date(2026, 4, 1): Decimal("1500.00"),
                datetime.date(2026, 5, 1): MONTHLY,
                JUNE: Decimal("1000.00"),
            },
        )

    def test_monthly_run_after_term_run_adds_nothing(self) -> None:
        self.ride()
        self.generate(self.structure, None, term=self.term)

        self.generate(self.structure, JUNE)

        self.assertEqual(self.lines_on(JUNE), {})
        self.assertEqual(len(self.charges()), 5)

    def test_renamed_term_is_still_caught_up(self) -> None:
        self.generate(self.structure, None, term=self.term)
        with tenant_context(self.tenant.id):
            Term.objects.filter(pk=self.term.pk).update(name="Autumn")
        self.ride(start=AUG)

        self.generate(self.structure, SEP)

        self.assertEqual(self.lines_on(SEP), {AUG: MONTHLY, SEP: MONTHLY})


class CatchUpTests(RiderBillingTestCase):
    """An earlier month is billed only if it was invoiced before the ride became active."""

    def test_assigned_after_invoice_is_caught_up_next_run(self) -> None:
        self.generate(self.structure, SEP)
        self.ride(start=datetime.date(2026, 9, 16))

        self.generate(self.structure, OCT)
        self.generate(self.structure, datetime.date(2026, 11, 1))

        self.assertEqual(self.lines_on(OCT), {SEP: Decimal("1500.00"), OCT: MONTHLY})
        self.assertEqual(
            self.lines_on(datetime.date(2026, 11, 1)), {datetime.date(2026, 11, 1): MONTHLY}
        )

    def test_approved_after_invoice_is_caught_up(self) -> None:
        ride = self.ride(
            start=SEP,
            status=AssignmentStatus.PENDING,
            activated_at=None,
            created_by=uuid.uuid4(),
        )
        self.generate(self.structure, SEP)
        with tenant_context(self.tenant.id):
            decide_assignment(
                assignment=ride,
                approve=True,
                note="",
                actor_id=self.user.pk,
                assert_reach=any_campus,
            )

        self.generate(self.structure, OCT)

        self.assertEqual(self.lines_on(SEP), {})
        self.assertEqual(self.lines_on(OCT), {SEP: MONTHLY, OCT: MONTHLY})

    def test_fee_set_later_does_not_back_bill(self) -> None:
        self.reprice(None)
        self.ride()
        self.generate(self.structure, SEP)
        self.assertEqual(self.charges(), [])
        self.reprice(MONTHLY)

        self.generate(self.structure, OCT)

        self.assertEqual(self.lines_on(OCT), {OCT: MONTHLY})

    def test_uninvoiced_holiday_month_is_not_caught_up(self) -> None:
        self.generate(self.structure, JUNE)
        self.ride(start=JUNE)

        self.generate(self.structure, AUG)

        self.assertEqual(self.lines_on(AUG), {JUNE: MONTHLY, AUG: MONTHLY})

    def test_rider_added_after_the_last_run_is_billed_now(self) -> None:
        march = datetime.date(2027, 3, 1)
        self.generate(self.structure, march)
        self.ride(start=datetime.date(2027, 3, 16))

        self.bill_now(datetime.date(2027, 3, 31))

        # 16 of March's 31 days.
        self.assertEqual(self.months_billed(), {march: Decimal("1548.39")})
        self.assertIsNone(self.bill_now(datetime.date(2027, 3, 31)))

    def test_a_leaver_is_billed_for_the_days_ridden(self) -> None:
        self.ride(end=datetime.date(2026, 9, 15))
        with tenant_context(self.tenant.id):
            StudentEnrollment.objects.filter(student=self.student).update(
                status=EnrollmentStatus.WITHDRAWN, end_date=datetime.date(2026, 9, 15)
            )
        self.generate(self.structure)
        self.assertEqual(self.charge_lines(), [])

        invoice = self.bill_now(SEP_END)

        self.assertEqual(invoice.balance_due, Decimal("1500.00"))
        self.assertEqual(self.charges()[0].period_end, datetime.date(2026, 9, 15))


class ChangedRideTests(RiderBillingTestCase):
    """A month is never billed above what its rides add up to."""

    def move_on_the_eleventh(self, ride: StudentTransportAssignment) -> None:
        """Ten days on the old route, twenty on one at 6000.00 a month."""
        self.end(ride, datetime.date(2026, 9, 10))
        self.ride(route=self.route(Decimal("6000.00")), start=datetime.date(2026, 9, 11))

    def test_route_change_after_invoice_bills_only_the_difference(self) -> None:
        ride = self.ride()
        self.generate(self.structure, SEP)
        self.move_on_the_eleventh(ride)

        self.generate(self.structure, OCT)

        # September adds up to 1000.00 + 4000.00, and 3000.00 of it is billed already.
        self.assertEqual(self.lines_on(OCT), {SEP: Decimal("2000.00"), OCT: Decimal("6000.00")})

    def test_a_charged_ride_counts_at_the_price_it_was_charged(self) -> None:
        ride = self.ride()
        self.generate(self.structure, SEP)
        self.reprice(Decimal("9000.00"))
        self.move_on_the_eleventh(ride)

        self.generate(self.structure, OCT)

        self.assertEqual(self.lines_on(OCT)[SEP], Decimal("2000.00"))

    def test_price_rise_leaves_invoiced_charge_unchanged(self) -> None:
        self.ride()
        self.generate(self.structure)
        self.reprice(Decimal("3500.00"))
        lab, _, _ = self.active_structure(name="Lab")

        self.generate(lab)

        self.assertEqual(self.months_billed(), {SEP: MONTHLY})
        (charge,) = self.charges()
        self.assertEqual((charge.unit_amount, charge.amount), (MONTHLY, MONTHLY))

    def test_a_ride_ended_after_its_invoice_gets_no_credit(self) -> None:
        ride = self.ride()
        self.generate(self.structure, SEP)
        self.end(ride, datetime.date(2026, 9, 10))

        self.generate(self.structure, OCT)

        self.assertEqual(self.lines_on(OCT), {})
        self.assertEqual(self.invoice(period_label="2026-10").balance_due, TUITION)
        # What is over-billed stays readable: the charge keeps its amount and price.
        self.assertEqual([charge.amount for charge in self.charges()], [MONTHLY])

    def test_a_ride_removed_after_its_invoice_still_counts_as_billed(self) -> None:
        """An exit removes a ride that has not started, even one a term run has billed."""
        ride = self.ride()
        self.generate(self.structure, SEP)
        self.change(ride, deleted_at=timezone.now())
        self.ride()
        lab, _, _ = self.active_structure(name="Lab")

        self.generate(lab, SEP)

        self.assertEqual(self.months_billed(), {SEP: MONTHLY})

    def test_a_ride_is_billed_only_for_the_session_it_belongs_to(self) -> None:
        """The session was cut to end mid-month after the ride was given a later last day."""
        self.ride(end=datetime.date(2026, 10, 20))
        middle = datetime.date(2026, 9, 15)
        with tenant_context(self.tenant.id):
            AcademicSession.objects.filter(pk=self.session.pk).update(end_date=middle)

        self.generate(self.structure, SEP)

        # The session's part of September is the whole month as far as its price goes.
        self.assertEqual(self.months_billed(), {SEP: MONTHLY})
        self.assertEqual(self.charges()[0].period_end, middle)


class ReleasedChargeTests(RiderBillingTestCase):
    """A cancelled invoice returns its charges to pending."""

    def release(self) -> StudentCharge:
        self.generate(self.structure)
        self.cancel(self.invoice())
        (charge,) = self.charges()
        self.assertEqual(charge.status, StudentChargeStatus.PENDING)
        return charge

    def test_cancel_then_regenerate_bills_again_once(self) -> None:
        self.ride()
        released = self.release()
        self.reprice(Decimal("3500.00"))

        self.generate(self.structure)
        self.generate(self.structure)

        (charge,) = self.charges()
        self.assertEqual((charge.pk, charge.amount), (released.pk, Decimal("3500.00")))
        self.assertEqual(self.lines_on(SEP), {SEP: Decimal("3500.00")})

    def test_a_released_charge_no_longer_owed_is_canceled(self) -> None:
        ride = self.ride()
        cases = {
            "the ride starts later": lambda: self.change(ride, start_date=OCT),
            "the price was removed": lambda: self.reprice(None),
        }
        for name, change in cases.items():
            with self.subTest(name):
                self.change(ride, start_date=SESSION_START)
                self.reprice(MONTHLY)
                self.generate(self.structure)
                self.cancel(self.invoice())
                change()

                self.generate(self.structure)

                self.assertEqual(self.lines_on(SEP), {})
                self.assertEqual(
                    {charge.status for charge in self.charges()}, {StudentChargeStatus.CANCELED}
                )
                self.cancel(self.invoice())

    def test_a_waived_month_is_never_billed_again(self) -> None:
        ride = self.ride()
        self.waive(self.release())
        # Another ride at the same price: the month still adds up to what was waived.
        self.end(ride, datetime.date(2026, 9, 10))
        self.ride(start=datetime.date(2026, 9, 11))

        self.generate(self.structure)

        self.assertEqual(self.lines_on(SEP), {})
        self.assertEqual([charge.status for charge in self.charges()], [StudentChargeStatus.WAIVED])

    def test_transport_off_or_no_head_leaves_invoices_unchanged(self) -> None:
        self.ride()
        head = self.transport_head
        cases = {
            "transport off": (
                lambda: disable_feature(self.tenant, "module.transport"),
                lambda: enable_feature(self.tenant, "module.transport"),
            ),
            "no head": (lambda: self.configure(fee_head_id=None), self.configure),
            "inactive head": (
                lambda: self.change(head, is_active=False),
                lambda: self.change(head, is_active=True),
            ),
            "deleted head": (
                lambda: self.change(head, deleted_at=timezone.now()),
                lambda: self.change(head, deleted_at=None),
            ),
        }
        for name, (turn_off, turn_on) in cases.items():
            with self.subTest(name):
                self.release()
                turn_off()

                result = self.generate(self.structure)

                self.assertEqual(result["issued"], 1)
                self.assertEqual(self.lines_on(SEP), {})
                self.assertEqual(self.invoice().balance_due, TUITION)
                self.assertEqual(self.charges()[0].status, StudentChargeStatus.PENDING)
                self.cancel(self.invoice())
                turn_on()


class DeleteRideTests(RiderBillingTestCase):
    def test_an_invoiced_ride_cannot_be_deleted_until_its_invoice_is_cancelled(self) -> None:
        ride = self.ride()
        self.generate(self.structure)
        with self.assertRaises(DomainRuleViolation):
            self.delete(ride)
        self.cancel(self.invoice())

        self.delete(ride)

        self.assertEqual(self.charges()[0].status, StudentChargeStatus.CANCELED)

    def test_deleting_a_waived_ride_keeps_the_waiver(self) -> None:
        ride = self.ride()
        self.generate(self.structure)
        self.cancel(self.invoice())
        self.waive(self.charges()[0])

        self.delete(ride)

        self.assertEqual(self.charges()[0].status, StudentChargeStatus.WAIVED)


class RunCostTests(RiderBillingTestCase):
    def test_generating_a_whole_session_is_a_bounded_number_of_queries(self) -> None:
        """Three invoices a month: billing three riders costs what billing one does."""
        self.ride()
        self.generate(self.structure, AUG)  # fills the feature and content-type caches

        with CaptureQueriesContext(connection) as one_rider:
            self.generate(self.structure, SEP)
        for student in self.students[1:]:
            self.ride(student, start=OCT)
        with CaptureQueriesContext(connection) as three_riders:
            self.generate(self.structure, OCT)

        self.assertEqual(len(self.charges(period_start=OCT)), 3)
        self.assertEqual(len(three_riders), len(one_rider))

    def test_a_run_locks_students_then_their_rides(self) -> None:
        """The order an exit, `:end` and a delete take, so none of them deadlocks with a run."""
        self.ride()

        with CaptureQueriesContext(connection) as captured:
            self.generate(self.structure)

        tables = locked_tables(captured)
        self.assertLess(
            tables.index("students"), tables.index("student_transport_assignments"), tables
        )
        self.assertNotIn("routes", tables)
