"""Riders billed on the school's normal invoice run (transport.md §20, ADR-0052)."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.fees_finance import charge_sources, services
from apps.fees_finance.models import (
    FeeHeadCategory,
    FeeInvoice,
    GrantValueType,
    LedgerEntry,
    PaymentMethod,
    StudentCharge,
    StudentChargeStatus,
)
from apps.fees_finance.tests.base import SESSION_START
from apps.fees_finance.tests.charge_base import OCT, SEP, InvoiceRunTestCase
from apps.fees_finance.tests.factories import DiscountFactory, LedgerAccountFactory
from apps.school_organization.models import AcademicSession, Term
from apps.student_management.models import EnrollmentStatus, StudentEnrollment
from apps.transport.assignments.services import decide_assignment, delete_assignment
from apps.transport.charges import billing_notes, raise_transport_charges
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
NOV, DEC = datetime.date(2026, 11, 1), datetime.date(2026, 12, 1)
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
        values = {
            "fee_head_id": str(self.transport_head.pk),
            "billing_starts_on": SESSION_START.isoformat(),
            **stored,
        }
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

    def approve(self, ride: StudentTransportAssignment, *, on: datetime.date) -> None:
        with (
            tenant_context(self.tenant.id),
            mock.patch("apps.transport.assignments.services.local_date_for", return_value=on),
        ):
            decide_assignment(
                assignment=ride,
                approve=True,
                note="",
                actor_id=self.user.pk,
                assert_reach=any_campus,
            )

    def request_ride(self, **fields) -> StudentTransportAssignment:
        pending = {"status": AssignmentStatus.PENDING, "activated_at": None}
        return self.ride(**pending, created_by=uuid.uuid4(), **fields)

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
        with tenant_context(self.tenant.id):
            self.assertEqual(
                charge_sources.applicable_sources(self.tenant.pk), [raise_transport_charges]
            )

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

    def test_an_active_ride_is_billed_beside_a_request_to_replace_it(self) -> None:
        ride = self.ride()
        self.request_ride(
            replaces=ride, route=self.route(Decimal("6000.00")), start=datetime.date(2026, 9, 11)
        )

        self.generate(self.structure)

        self.assertEqual(self.lines_on(SEP), {SEP: MONTHLY})
        self.assertEqual([charge.source_reference for charge in self.charges()], [ride.pk])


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
        self.generate(self.structure, NOV)

        self.assertEqual(self.lines_on(OCT), {SEP: Decimal("1500.00"), OCT: MONTHLY})
        self.assertEqual(self.lines_on(NOV), {NOV: MONTHLY})

    def test_approved_after_invoice_is_caught_up(self) -> None:
        ride = self.request_ride(start=SEP)
        self.generate(self.structure, SEP)
        self.approve(ride, on=datetime.date(2026, 9, 16))

        self.generate(self.structure, OCT)

        self.assertEqual(self.lines_on(SEP), {})
        # The ride starts on the day it was approved.
        self.assertEqual(self.lines_on(OCT), {SEP: Decimal("1500.00"), OCT: MONTHLY})

    def test_fee_set_later_does_not_back_bill(self) -> None:
        self.reprice(None)
        self.ride()
        self.generate(self.structure, SEP)
        self.assertEqual(self.charges(), [])
        self.reprice(MONTHLY)

        self.generate(self.structure, OCT)

        self.assertEqual(self.lines_on(OCT), {OCT: MONTHLY})

    def test_fee_set_after_a_catch_up_run_does_not_back_bill(self) -> None:
        """October's run looked at September too, and found no price."""
        self.reprice(None)
        self.generate(self.structure, SEP)
        self.ride(start=datetime.date(2026, 9, 10))
        self.generate(self.structure, OCT)
        self.reprice(MONTHLY)

        self.generate(self.structure, NOV)

        self.assertEqual(self.months_billed(), {NOV: MONTHLY})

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

    def test_billing_now_leaves_out_an_earlier_month_never_invoiced(self) -> None:
        self.ride(start=AUG)

        self.bill_now(SEP_END)
        self.assertEqual(self.months_billed(), {SEP: MONTHLY})

        self.bill_now(AUG)
        self.assertEqual(self.months_billed(), {AUG: MONTHLY, SEP: MONTHLY})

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


class BillingStartTests(RiderBillingTestCase):
    """No month before `billing_starts_on` is charged, however it would come up."""

    def test_a_mid_session_rollout_bills_from_its_start_month(self) -> None:
        self.configure(billing_starts_on=DEC.isoformat())
        invoiced = [datetime.date(2026, month, 1) for month in range(4, 12)]
        for month in invoiced:
            self.generate(self.structure, month)
        self.ride()

        self.generate(self.structure, DEC)

        self.assertEqual(self.lines_on(DEC), {DEC: MONTHLY})

        # Moved back, it reaches the earlier months only for a ride newer than every invoice.
        self.configure(billing_starts_on=SESSION_START.isoformat())
        self.ride(self.students[1])
        january = datetime.date(2027, 1, 1)
        self.generate(self.structure, january)

        self.assertEqual(self.lines_on(january), {january: MONTHLY})
        late = self.invoice(student=self.students[1], period_label="2027-01")
        self.assertEqual(
            self.months_billed(fee_invoice=late),
            dict.fromkeys([*invoiced, DEC, january], MONTHLY),
        )

    def test_a_term_run_and_billing_now_start_there_too(self) -> None:
        self.configure(billing_starts_on=JULY.isoformat())
        self.ride()

        self.assertIsNone(self.bill_now(JUNE))
        self.generate(self.structure, None, term=self.term)

        self.assertEqual(self.months_billed(), {JULY: MONTHLY, AUG: MONTHLY})

    def test_with_no_start_stored_a_run_bills_only_its_own_months(self) -> None:
        self.configure(billing_starts_on=None)
        self.generate(self.structure, SEP)
        self.ride(start=datetime.date(2026, 9, 16))

        self.generate(self.structure, OCT)

        self.assertEqual(self.months_billed(), {OCT: MONTHLY})

    def test_a_pending_charge_from_before_the_start_is_canceled(self) -> None:
        self.ride()
        self.generate(self.structure, SEP)
        self.cancel(self.invoice())
        self.configure(billing_starts_on=OCT.isoformat())

        self.generate(self.structure, OCT)

        self.assertEqual(self.charges(period_start=SEP)[0].status, StudentChargeStatus.CANCELED)
        self.assertEqual(self.lines_on(OCT), {OCT: MONTHLY})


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

    def test_a_new_part_month_rule_does_not_reopen_a_settled_month(self) -> None:
        self.configure(part_month="full_month")
        ride = self.ride()
        self.generate(self.structure, SEP)
        self.move_on_the_eleventh(ride)
        self.generate(self.structure, OCT)
        self.configure(part_month="daily")

        self.generate(self.structure, NOV)

        # By days, September would owe 5000.00. It was settled at the first ride's 3000.00.
        self.assertEqual(self.lines_on(SEP), {SEP: MONTHLY})
        self.assertEqual(self.lines_on(OCT), {OCT: Decimal("6000.00")})
        self.assertEqual(self.lines_on(NOV), {NOV: Decimal("6000.00")})

    def test_regenerating_the_first_month_bills_what_the_route_change_left(self) -> None:
        ride = self.ride()
        self.generate(self.structure, SEP)
        self.move_on_the_eleventh(ride)
        self.generate(self.structure, OCT)
        self.cancel(self.invoice(period_label="2026-09"))

        self.generate(self.structure, SEP)

        # The month owes 5000.00 and the new ride's charge holds 2000.00 of it.
        self.assertEqual(self.lines_on(SEP), {SEP: MONTHLY})
        september = self.charges(period_start=SEP, status=StudentChargeStatus.INVOICED)
        self.assertEqual(sum(charge.amount for charge in september), Decimal("5000.00"))

    def test_a_ride_an_earlier_invoice_passed_over_is_not_charged_through_another(self) -> None:
        self.reprice(None)
        ride = self.ride()
        self.generate(self.structure, SEP)
        self.reprice(MONTHLY)
        self.move_on_the_eleventh(ride)

        self.generate(self.structure, OCT)

        self.assertEqual(self.lines_on(OCT)[SEP], Decimal("4000.00"))

    def test_a_ride_another_charge_paid_for_counts_at_the_next_change(self) -> None:
        first = self.ride()
        self.generate(self.structure, SEP)
        self.end(first, datetime.date(2026, 9, 10))
        second = self.ride(start=datetime.date(2026, 9, 11))
        lab, _, _ = self.active_structure(name="Lab")
        self.generate(lab, SEP)
        self.end(second, datetime.date(2026, 9, 20))
        self.ride(route=self.route(Decimal("6000.00")), start=datetime.date(2026, 9, 21))

        self.generate(self.structure, OCT)

        # September owes 1000.00 + 1000.00 + 2000.00, and 3000.00 of it is billed already.
        self.assertEqual(self.lines_on(OCT), {SEP: Decimal("1000.00"), OCT: Decimal("6000.00")})

    def test_a_ride_is_billed_when_the_charge_that_paid_for_it_is_released(self) -> None:
        self.generate(self.structure, SEP)
        first = self.ride(start=datetime.date(2026, 9, 16))
        self.generate(self.structure, OCT)
        self.end(first, datetime.date(2026, 9, 20))
        self.ride(start=datetime.date(2026, 9, 21))
        lab, _, _ = self.active_structure(name="Lab")
        self.generate(lab, SEP)
        self.cancel(self.invoice(period_label="2026-10"))

        self.generate(self.structure, OCT)

        september = self.charges(period_start=SEP, status=StudentChargeStatus.INVOICED)
        self.assertEqual(
            sorted(charge.amount for charge in september), [Decimal("500.00"), Decimal("1000.00")]
        )

    def test_a_replacement_approved_after_two_invoices_bills_from_the_approval_day(self) -> None:
        ride = self.ride()
        request = self.request_ride(
            replaces=ride, route=self.route(Decimal("6000.00")), start=datetime.date(2026, 9, 11)
        )
        self.generate(self.structure, SEP)
        self.generate(self.structure, OCT)
        self.approve(request, on=datetime.date(2026, 10, 16))

        self.generate(self.structure, NOV)

        # October owes 15 days at 3000.00 and 16 at 6000.00, 4548.39 rounded once, less 3000.00.
        self.assertEqual(self.lines_on(NOV), {OCT: Decimal("1548.39"), NOV: Decimal("6000.00")})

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

    def test_a_released_catch_up_is_billed_after_a_later_invoice_of_its_month(self) -> None:
        self.generate(self.structure, SEP)
        self.ride(start=datetime.date(2026, 9, 16))
        self.generate(self.structure, OCT)
        lab, _, _ = self.active_structure(name="Lab")
        self.generate(lab, SEP)
        self.cancel(self.invoice(period_label="2026-10"))

        self.generate(self.structure, OCT)

        self.assertEqual(self.lines_on(OCT), {SEP: Decimal("1500.00"), OCT: MONTHLY})

    def test_a_removed_rides_released_charge_is_canceled(self) -> None:
        """Whether the student is billed by a run or on their own, with no ride left."""
        cases = {
            "a run": lambda: self.generate(self.structure),
            "bill now": lambda: self.bill_now(SEP_END),
        }
        for name, bill in cases.items():
            with self.subTest(name):
                ride = self.ride()
                self.generate(self.structure)
                self.change(ride, deleted_at=timezone.now())
                self.cancel(self.invoice())

                bill()

                self.assertEqual(
                    {charge.status for charge in self.charges()}, {StudentChargeStatus.CANCELED}
                )
                if name == "a run":
                    self.cancel(self.invoice())

    def test_a_waived_month_is_never_billed_again(self) -> None:
        ride = self.ride()
        self.waive(self.release())
        # Another ride at the same price: the month still adds up to what was waived.
        self.end(ride, datetime.date(2026, 9, 10))
        self.ride(start=datetime.date(2026, 9, 11))

        self.generate(self.structure)

        self.assertEqual(self.lines_on(SEP), {})
        self.assertEqual(
            {charge.status for charge in self.charges()},
            {StudentChargeStatus.WAIVED, StudentChargeStatus.COVERED},
        )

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


class FixedTransportGrantTests(RiderBillingTestCase):
    """A fixed discount on the transport head is given once a month (ADR-0052)."""

    def setUp(self) -> None:
        super().setUp()
        self.grant(self.student)
        ride = self.ride()
        self.generate(self.structure, SEP)
        self.assertEqual(self.invoice().discount_total, Decimal("500.00"))
        self.dearer_from_the_eleventh(ride)

    def grant(self, student) -> None:
        with tenant_context(self.tenant.id):
            DiscountFactory(
                tenant=self.tenant,
                student=student,
                academic_session=self.session,
                discount_type=GrantValueType.FIXED,
                value=Decimal("500.00"),
                fee_head=self.transport_head,
            )

    def dearer_from_the_eleventh(self, ride: StudentTransportAssignment) -> None:
        self.end(ride, datetime.date(2026, 9, 10))
        self.ride(
            ride.student,
            route=self.route(Decimal("6000.00")),
            start=datetime.date(2026, 9, 11),
        )

    def test_a_regenerated_invoice_gives_it_back(self) -> None:
        self.generate(self.structure, OCT)
        self.cancel(self.invoice(period_label="2026-09"))

        self.generate(self.structure, SEP)

        invoice = self.invoice(period_label="2026-09")
        self.assertEqual(
            (invoice.subtotal, invoice.discount_total), (MONTHLY + TUITION, Decimal("500.00"))
        )

    def test_one_granted_after_the_first_invoice_is_given_on_the_next(self) -> None:
        student = self.students[1]
        ride = self.ride(student)
        first = self.bill_now(SEP_END, student)
        self.assertEqual(first.discount_total, Decimal("0.00"))
        self.grant(student)
        self.dearer_from_the_eleventh(ride)

        second = self.bill_now(SEP_END, student)

        self.assertEqual(
            (second.subtotal, second.discount_total), (Decimal("2000.00"), Decimal("500.00"))
        )

    def test_a_second_invoice_of_the_month_does_not_give_it_again(self) -> None:
        invoice = self.bill_now(SEP_END)

        self.assertEqual(
            (invoice.subtotal, invoice.discount_total), (Decimal("2000.00"), Decimal("0.00"))
        )

    def test_the_next_month_gives_it_to_its_own_line_only(self) -> None:
        self.generate(self.structure, OCT)

        invoice = self.invoice(period_label="2026-10")
        discounts = {
            line.amount: line.discount_amount for line in self.charge_lines(fee_invoice=invoice)
        }
        self.assertEqual(
            discounts,
            {Decimal("2000.00"): Decimal("0.00"), Decimal("6000.00"): Decimal("500.00")},
        )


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


class RunWarningTests(RiderBillingTestCase):
    """What the run's job result says it could not bill."""

    def setUp(self) -> None:
        super().setUp()
        # Inside the session: once it is over, no later run catches anything up.
        clock = mock.patch(
            "apps.transport.charges.local_date_for", return_value=datetime.date(2026, 9, 20)
        )
        clock.start()
        self.addCleanup(clock.stop)

    def warnings(self, month: datetime.date | None = SEP, *, term=None) -> dict[str, int]:
        found = self.generate(self.structure, month, term=term)["warnings"]
        self.assertEqual({warning["source"] for warning in found} - {"transport"}, set())
        return {warning["code"]: warning["count"] for warning in found}

    def test_riders_with_no_fee_head_are_counted_on_every_run(self) -> None:
        self.configure(fee_head_id=None)
        self.ride()
        self.ride(self.students[1], route=self.route(None))

        self.assertEqual(self.warnings(), {"no_fee_head": 2})
        # Everyone is invoiced now, and the riders are still not billed.
        self.assertEqual(self.warnings(), {"no_fee_head": 2})

    def test_a_ride_with_no_price_is_counted_on_every_run(self) -> None:
        self.ride()
        self.ride(self.students[1], route=self.route(None))

        self.assertEqual(self.warnings(), {"no_price": 1})
        self.assertEqual(self.warnings(), {"no_price": 1})

    def test_a_rider_is_counted_once_in_a_run_of_many_months(self) -> None:
        self.reprice(None)
        self.ride()

        self.assertEqual(self.warnings(None, term=self.term), {"no_price": 1})

    def test_months_before_billing_starts_count_only_without_a_fee_head(self) -> None:
        self.reprice(None)
        self.ride()
        self.configure(billing_starts_on=OCT.isoformat())
        self.assertEqual(self.warnings(SEP), {})
        self.assertEqual(self.warnings(OCT), {"no_price": 1})

        self.configure(billing_starts_on=OCT.isoformat(), fee_head_id=None)

        self.assertEqual(self.warnings(SEP), {"no_fee_head": 1})

    def test_nobody_is_counted_who_owes_nothing_for_the_period(self) -> None:
        self.configure(fee_head_id=None)
        self.ride(route=self.route(Decimal("0.00")))
        self.ride(self.students[1], end=datetime.date(2026, 8, 31))
        self.request_ride(student=self.students[2])

        self.assertEqual(self.warnings(), {})

    def test_a_rider_billed_before_the_head_was_cleared_is_not_counted(self) -> None:
        self.ride()
        self.assertEqual(self.warnings(), {})
        self.configure(fee_head_id=None)

        self.assertEqual(self.warnings(SEP), {})
        self.assertEqual(self.warnings(OCT), {"no_fee_head": 1})

    def test_choosing_the_head_and_running_again_is_not_silent(self) -> None:
        self.configure(fee_head_id=None)
        self.ride()
        self.ride(self.students[1])
        self.assertEqual(self.warnings(), {"no_fee_head": 2})
        self.configure()

        self.assertEqual(self.warnings(), {"passed_over": 2})
        # The next month's run does not go back for them either.
        self.assertEqual(self.warnings(OCT), {})
        self.assertEqual(self.months_billed(fee_invoice__student=self.student), {OCT: MONTHLY})

        self.bill_now(SEP)

        self.assertEqual(self.warnings(), {"passed_over": 1})

    def test_setting_the_price_and_running_again_is_not_silent(self) -> None:
        self.reprice(None)
        self.ride()
        self.assertEqual(self.warnings(), {"no_price": 1})
        self.reprice(MONTHLY)

        self.assertEqual(self.warnings(), {"passed_over": 1})

    def test_a_ride_the_next_run_catches_up_is_not_counted(self) -> None:
        self.generate(self.structure)
        self.ride()

        self.assertEqual(self.warnings(), {})

        self.generate(self.structure, OCT)
        self.assertEqual(self.lines_on(OCT), {SEP: MONTHLY, OCT: MONTHLY})

    def test_a_late_ride_no_run_catches_up_is_counted(self) -> None:
        self.configure(billing_starts_on=None)
        self.generate(self.structure)
        self.ride()

        self.assertEqual(self.warnings(), {"passed_over": 1})

    def test_a_student_counts_under_one_reason(self) -> None:
        """One ride with no price, and one that was passed over, in the same month."""
        self.reprice(None)
        self.ride(end=datetime.date(2026, 9, 15))
        self.ride(route=self.route(None), start=datetime.date(2026, 9, 16))
        self.generate(self.structure)
        self.reprice(MONTHLY)

        self.assertEqual(self.warnings(), {"no_price": 1})

    def test_a_school_without_transport_is_not_warned(self) -> None:
        self.configure(fee_head_id=None)
        self.ride()
        disable_feature(self.tenant, "module.transport")

        self.assertEqual(self.warnings(), {})

    def test_counting_locks_nothing_and_costs_the_same_for_any_number_of_riders(self) -> None:
        self.ride()
        run = charge_sources.ChargeRun(
            tenant_id=self.tenant.pk,
            session_id=self.session.pk,
            student_ids=tuple(student.pk for student in self.students),
            window=(SEP, SEP_END),
            actor_id=None,
        )
        self.configure(fee_head_id=None)
        with tenant_context(self.tenant.id):
            billing_notes(run)  # fills the feature cache
            with CaptureQueriesContext(connection) as one_rider:
                self.assertEqual(billing_notes(run), [("no_fee_head", 1)])
        for student in self.students[1:]:
            self.ride(student)

        with (
            tenant_context(self.tenant.id),
            CaptureQueriesContext(connection) as three_riders,
        ):
            self.assertEqual(billing_notes(run), [("no_fee_head", 3)])

        self.assertEqual(len(three_riders), len(one_rider))
        self.assertEqual(locked_tables(three_riders), [])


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

    def test_a_run_locks_no_student_while_transport_is_off(self) -> None:
        self.ride()
        disable_feature(self.tenant, "module.transport")

        with CaptureQueriesContext(connection) as captured:
            self.generate(self.structure)

        self.assertNotIn("students", locked_tables(captured))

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
