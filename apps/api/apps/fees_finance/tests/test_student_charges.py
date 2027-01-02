"""Charges another module raises for one student, billed on the normal invoice (ADR-0052)."""

from __future__ import annotations

import datetime
import uuid
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

from django.db import IntegrityError, connection, transaction
from django.db.models import Sum
from django.test import SimpleTestCase, TransactionTestCase
from django.test.utils import CaptureQueriesContext

from apps.fees_finance import charge_sources, invoicing, services
from apps.fees_finance.charge_sources import SourceNotes, register_charge_source
from apps.fees_finance.models import (
    FeeFrequency,
    FeeInvoice,
    FeeInvoiceLine,
    FeeStructureStatus,
    GrantValueType,
    InvoiceLineSource,
    LedgerEntry,
    PaymentMethod,
    StudentCharge,
    StudentChargeStatus,
)
from apps.fees_finance.tests.base import SESSION_END, SESSION_START, FeesFinanceAPITestCase
from apps.fees_finance.tests.charge_base import (
    OCT,
    RIDE_PRICE,
    SEP,
    SOURCE_MODULE,
    ChargeTestCase,
    FakeRides,
    isolate_charge_sources,
    raise_charge,
)
from apps.fees_finance.tests.concurrency import call_in_thread
from apps.fees_finance.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    DiscountFactory,
    FeeHeadFactory,
    FeeInvoiceFactory,
    FeeScheduleFactory,
    FeeStructureFactory,
    FineFactory,
    LedgerAccountFactory,
    ScholarshipFactory,
    SectionFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    TenantFactory,
    fine_head,
)
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_atomic, tenant_context
from core.tenancy.tests.concurrency import LOCK_WAIT_SECONDS, LockWaitMixin

ZERO = Decimal("0.00")


class ChargeSourceRegistryTests(SimpleTestCase):
    def test_registering_a_source_twice_calls_it_once(self) -> None:
        isolate_charge_sources(self)
        calls: list = []
        billed = uuid.uuid4()

        def source(run) -> list[uuid.UUID]:
            calls.append(run)
            return [billed]

        register_charge_source(source)
        register_charge_source(source)
        run = charge_sources.ChargeRun(
            tenant_id=uuid.uuid4(),
            session_id=uuid.uuid4(),
            student_ids=(uuid.uuid4(),),
            window=(SEP, datetime.date(2026, 9, 30)),
            actor_id=None,
        )

        sources = charge_sources.applicable_sources(run.tenant_id)
        self.assertEqual(charge_sources.confirmed_charge_ids(run, sources), {billed})
        self.assertEqual(calls, [run])

    def test_a_source_that_does_not_apply_is_left_out(self) -> None:
        isolate_charge_sources(self)
        school = uuid.uuid4()

        def source(run) -> list[uuid.UUID]:
            return []

        register_charge_source(source, applies=lambda tenant_id: tenant_id == school)

        self.assertEqual(charge_sources.applicable_sources(school), [source])
        self.assertEqual(charge_sources.applicable_sources(uuid.uuid4()), [])

    def test_notes_are_read_even_where_the_source_does_not_apply(self) -> None:
        isolate_charge_sources(self)
        notes = SourceNotes(SOURCE_MODULE, lambda run: [("no_head", 4), ("no_price", 0)])
        register_charge_source(lambda run: [], applies=lambda tenant_id: False, notes=notes)
        run = charge_sources.ChargeRun(
            tenant_id=uuid.uuid4(),
            session_id=uuid.uuid4(),
            student_ids=(uuid.uuid4(),),
            window=(SEP, datetime.date(2026, 9, 30)),
            actor_id=None,
        )

        self.assertEqual(
            charge_sources.run_warnings(run),
            [{"source": SOURCE_MODULE, "code": "no_head", "count": 4}],
        )


class ChargedInvoiceTests(ChargeTestCase):
    def test_rider_gets_one_charge_line_non_rider_none(self) -> None:
        structure, _, _ = self.active_structure()

        self.generate(structure)

        (line,) = self.charge_lines()
        (charge,) = self.charges()
        self.assertEqual(line.fee_invoice_id, self.invoice().pk)
        self.assertEqual(line.amount, RIDE_PRICE)
        self.assertEqual(line.source_id, charge.pk)
        self.assertEqual(charge.status, StudentChargeStatus.INVOICED)
        self.assertEqual(self.invoice().balance_due, Decimal("4000.00"))
        self.assertEqual(self.invoice(self.students[1]).balance_due, Decimal("1000.00"))

    def test_a_run_offers_a_source_only_the_students_it_will_bill(self) -> None:
        structure, _, _ = self.active_structure()
        self.generate(structure)
        with tenant_context(self.tenant.id):
            late = StudentFactory(tenant=self.tenant, campus=self.campus)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=late,
                academic_session=self.session,
                school_class=self.school_class,
                section=self.section,
                enrollment_date=SESSION_START,
            )

        self.generate(structure)

        first, second = self.rides.runs
        self.assertEqual(set(first.student_ids), {student.pk for student in self.students})
        self.assertEqual(second.student_ids, (late.pk,))
        self.assertEqual(second.window, (SEP, datetime.date(2026, 9, 30)))
        self.assertEqual(second.session_id, self.session.pk)

    def test_notes_cover_the_students_already_invoiced(self) -> None:
        noted: list[charge_sources.ChargeRun] = []

        def notes(run: charge_sources.ChargeRun) -> list[tuple[str, int]]:
            noted.append(run)
            return [("missed", len(run.student_ids))]

        isolate_charge_sources(self)
        register_charge_source(self.rides, notes=SourceNotes(SOURCE_MODULE, notes))
        structure, _, _ = self.active_structure()

        results = [self.generate(structure) for _ in range(2)]

        self.assertEqual([result["issued"] for result in results], [3, 0])
        warning = {"source": SOURCE_MODULE, "code": "missed", "count": 3}
        self.assertEqual([result["warnings"] for result in results], [[warning]] * 2)
        self.assertEqual({run.window for run in noted}, {(SEP, datetime.date(2026, 9, 30))})

    def test_line_posts_to_the_charge_heads_income_account(self) -> None:
        structure, _, _ = self.active_structure()
        self.generate(structure)

        with tenant_context(self.tenant.id):
            payment = services.record_payment(
                invoice=self.invoice(),
                amount=Decimal("4000.00"),
                method=PaymentMethod.CASH,
                reference_no=None,
                gateway_provider=None,
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
                idempotency_key=None,
            )
            credits = {
                entry.ledger_account_id: entry.credit
                for entry in LedgerEntry.objects.filter(reference_id=payment.pk, credit__gt=0)
            }

        self.assertEqual(
            credits,
            {self.fee_income.pk: Decimal("1000.00"), self.transport_income.pk: RIDE_PRICE},
        )

    def test_rerun_adds_nothing(self) -> None:
        structure, _, _ = self.active_structure()
        self.generate(structure)

        result = self.generate(structure)

        self.assertEqual((result["issued"], result["skipped"]), (0, 3))
        self.assertEqual(len(self.charge_lines()), 1)
        self.assertEqual(len(self.charges()), 1)

    def test_a_second_structure_in_the_same_month_does_not_charge_again(self) -> None:
        tuition, _, _ = self.active_structure(name="Tuition")
        lab, _, _ = self.active_structure(name="Lab")

        self.generate(tuition)
        self.generate(lab)

        self.assertEqual(len(self.charge_lines()), 1)
        self.assertEqual(self.invoice(fee_structure=lab).balance_due, Decimal("1000.00"))

    def test_term_run_bills_each_month_once(self) -> None:
        structure, _, _ = self.active_structure()

        self.generate(structure, None, term=self.term)

        self.assertEqual([charge.period_start.month for charge in self.charges()], [4, 5, 6, 7, 8])
        self.assertEqual(len(self.charge_lines()), 5)
        self.assertEqual(self.invoice().subtotal, Decimal("16000.00"))

    def test_monthly_run_after_term_run_adds_nothing(self) -> None:
        structure, _, _ = self.active_structure()
        self.generate(structure, None, term=self.term)

        self.generate(structure, datetime.date(2026, 6, 1))

        june = self.invoice(period_label="2026-06")
        self.assertEqual(self.charge_lines(fee_invoice=june), [])
        self.assertEqual(len(self.charge_lines()), 5)

    def test_price_rise_leaves_invoiced_charge_unchanged(self) -> None:
        tuition, _, _ = self.active_structure(name="Tuition")
        lab, _, _ = self.active_structure(name="Lab")
        self.generate(tuition)
        self.rides.price = Decimal("3500.00")

        self.generate(lab)

        (charge,) = self.charges()
        (line,) = self.charge_lines()
        self.assertEqual((charge.unit_amount, charge.amount), (RIDE_PRICE, RIDE_PRICE))
        self.assertEqual(line.amount, RIDE_PRICE)

    def test_a_catch_up_charge_is_its_own_line(self) -> None:
        structure, _, _ = self.active_structure()
        self.rides.missed_months = [SEP]

        self.generate(structure, OCT)

        self.assertEqual(
            [line.description for line in self.charge_lines()],
            ["Bus, October 2026", "Bus, September 2026"],
        )
        self.assertEqual(self.invoice().subtotal, Decimal("7000.00"))

    def test_charges_keep_the_structures_due_date(self) -> None:
        structure, _, _ = self.active_structure()

        self.generate(structure)

        self.assertEqual(self.invoice().due_date, datetime.date(2026, 9, 10))

    def test_the_period_billed_is_stored_on_the_invoice(self) -> None:
        structure, _, _ = self.active_structure()

        self.generate(structure)

        invoice = self.invoice()
        self.assertEqual(
            (invoice.period_start, invoice.period_end), (SEP, datetime.date(2026, 9, 30))
        )


class UnchangedInvoiceTests(FeesFinanceAPITestCase):
    """What a school that raises no charges is billed, value by value."""

    def setUp(self) -> None:
        super().setUp()
        isolate_charge_sources(self)
        self.structure, self.head, self.schedule = self.active_structure()
        with tenant_context(self.tenant.id):
            DiscountFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                value=Decimal("20.00"),
            )
        head = fine_head(self.tenant, self.fine_income)
        with tenant_context(self.tenant.id):
            self.fine = FineFactory(
                tenant=self.tenant, student=self.student, fee_head=head, amount=Decimal("250.00")
            )

    def assert_todays_invoices(self) -> None:
        with tenant_context(self.tenant.id):
            result = services.generate_invoices(
                structure=self.structure,
                period_start=SEP,
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
            )
            invoice = FeeInvoice.objects.get(student=self.student)
            header = FeeInvoice.objects.filter(pk=invoice.pk).values(
                "student_enrollment_id",
                "academic_session_id",
                "fee_structure_id",
                "period_label",
                "issue_date",
                "due_date",
                "status",
                "subtotal",
                "discount_total",
                "fine_total",
                "paid_total",
                "balance_due",
            )[0]
            columns = ("fee_head_id", "description", "amount", "discount_amount")
            source = ("source_type", "source_id")
            lines = set(
                FeeInvoiceLine.objects.filter(fee_invoice=invoice).values_list(*columns, *source)
            )
            others = FeeInvoice.objects.exclude(pk=invoice.pk)
            numbers = sorted(FeeInvoice.objects.values_list("invoice_no", flat=True))
            other_totals = [(other.subtotal, other.balance_due) for other in others]
            other_lines = FeeInvoiceLine.objects.exclude(fee_invoice=invoice).count()

        self.assertEqual((result["issued"], result["skipped"]), (3, 0))
        self.assertEqual(
            header,
            {
                "student_enrollment_id": self.enrollments[0].pk,
                "academic_session_id": self.session.pk,
                "fee_structure_id": self.structure.pk,
                "period_label": "2026-09",
                "issue_date": SEP,
                "due_date": datetime.date(2026, 9, 10),
                "status": "issued",
                "subtotal": Decimal("1000.00"),
                "discount_total": Decimal("200.00"),
                "fine_total": Decimal("250.00"),
                "paid_total": ZERO,
                "balance_due": Decimal("1050.00"),
            },
        )
        self.assertEqual(
            lines,
            {
                (
                    self.head.pk,
                    self.head.name,
                    Decimal("1000.00"),
                    Decimal("200.00"),
                    "schedule",
                    self.schedule.pk,
                ),
                (
                    self.fine.fee_head_id,
                    "Other: Overdue library book",
                    Decimal("250.00"),
                    ZERO,
                    "fine",
                    self.fine.pk,
                ),
            },
        )
        self.assertEqual(numbers, ["INV-2026-00001", "INV-2026-00002", "INV-2026-00003"])
        self.assertEqual(other_totals, [(Decimal("1000.00"), Decimal("1000.00"))] * 2)
        self.assertEqual(other_lines, 2)

    def test_no_source_registered(self) -> None:
        self.assert_todays_invoices()

    def test_a_source_that_returns_nothing(self) -> None:
        register_charge_source(lambda run: [])

        self.assert_todays_invoices()

    def test_a_pending_charge_no_source_confirms(self) -> None:
        with tenant_context(self.tenant.id):
            charge = raise_charge(self, student=self.student, fee_head=self.head)

        self.assert_todays_invoices()

        with tenant_context(self.tenant.id):
            charge.refresh_from_db()
        self.assertEqual(charge.status, StudentChargeStatus.PENDING)


class SourceTurnedOffTests(ChargeTestCase):
    def test_a_charge_released_by_a_cancelled_invoice_stays_unbilled(self) -> None:
        structure, _, _ = self.active_structure()
        self.generate(structure)
        self.cancel(self.invoice())
        self.rides.on = False

        self.generate(structure)

        self.assertEqual(self.charge_lines(fee_invoice=self.invoice()), [])
        self.assertEqual(self.invoice().balance_due, Decimal("1000.00"))
        self.assertEqual(self.charges()[0].status, StudentChargeStatus.PENDING)


class ConfirmedChargeTests(ChargeTestCase):
    """A run bills only pending charges of the students and session it is billing."""

    def test_a_confirmed_charge_of_another_student_is_not_billed(self) -> None:
        with tenant_context(self.tenant.id):
            outsider = StudentFactory(tenant=self.tenant, campus=self.campus)
            charge = raise_charge(self, student=outsider, fee_head=self.transport_head)
        isolate_charge_sources(self)
        register_charge_source(lambda run: [charge.pk])
        structure, _, _ = self.active_structure()

        self.generate(structure)

        self.assertEqual(self.charge_lines(), [])
        self.assertEqual(self.charges()[0].status, StudentChargeStatus.PENDING)

    def test_a_canceled_charge_is_not_billed(self) -> None:
        with tenant_context(self.tenant.id):
            charge = raise_charge(self, student=self.student, fee_head=self.transport_head)
            services.cancel_pending_charge(charge=charge, actor_id=self.user.pk)
        isolate_charge_sources(self)
        register_charge_source(lambda run: [charge.pk])
        structure, _, _ = self.active_structure()

        self.generate(structure)

        self.assertEqual(self.charge_lines(), [])


class GrantOnChargeTests(ChargeTestCase):
    def grant_discount(self, **fields):
        with tenant_context(self.tenant.id):
            return DiscountFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                **fields,
            )

    def charge_only_structure(self):
        """An active structure whose only schedule is not due in September."""
        with tenant_context(self.tenant.id):
            structure = FeeStructureFactory(
                tenant=self.tenant,
                academic_session=self.session,
                status=FeeStructureStatus.ACTIVE,
            )
            FeeScheduleFactory(
                tenant=self.tenant,
                fee_structure=structure,
                fee_head=FeeHeadFactory(tenant=self.tenant, ledger_account=self.fee_income),
                frequency=FeeFrequency.PER_TERM,
                term=self.term,
                due_day=None,
            )
        return structure

    def test_charge_head_discount_and_all_heads_scholarship_apply(self) -> None:
        with tenant_context(self.tenant.id):
            ScholarshipFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                value=Decimal("50.00"),
            )
        self.grant_discount(value=Decimal("10.00"), fee_head=self.transport_head)
        structure, _, _ = self.active_structure()

        self.generate(structure)

        # The scholarship halves both lines; the discount then takes 10% of the charge only.
        (line,) = self.charge_lines()
        self.assertEqual(line.discount_amount, Decimal("1800.00"))
        self.assertEqual(self.invoice().discount_total, Decimal("2300.00"))

    def test_a_fixed_all_heads_grant_is_spent_once_across_the_invoice(self) -> None:
        self.grant_discount(discount_type=GrantValueType.FIXED, value=Decimal("1200.00"))
        structure, _, _ = self.active_structure()

        self.generate(structure)

        (line,) = self.charge_lines()
        self.assertEqual(line.discount_amount, Decimal("200.00"))
        self.assertEqual(self.invoice().discount_total, Decimal("1200.00"))

    def test_charge_only_invoice_skips_fixed_all_heads_grant(self) -> None:
        self.grant_discount(discount_type=GrantValueType.FIXED, value=Decimal("500.00"))
        with tenant_context(self.tenant.id):
            ScholarshipFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                coverage_type=GrantValueType.FIXED,
                value=Decimal("400.00"),
            )

        self.generate(self.charge_only_structure())

        self.assertEqual(self.invoice().subtotal, RIDE_PRICE)
        self.assertEqual(self.invoice().discount_total, ZERO)

    def test_charge_only_invoice_keeps_percent_and_own_head_grants(self) -> None:
        self.grant_discount(value=Decimal("10.00"))
        self.grant_discount(
            discount_type=GrantValueType.FIXED,
            value=Decimal("500.00"),
            fee_head=self.transport_head,
        )

        self.generate(self.charge_only_structure())

        self.assertEqual(self.invoice().discount_total, Decimal("800.00"))

    def test_expired_grant_does_not_reduce_catch_up_line(self) -> None:
        """The ride was in September, but the grant is checked on the October run's date."""
        self.grant_discount(value=Decimal("10.00"), valid_to=datetime.date(2026, 9, 30))
        self.grant_discount(value=Decimal("5.00"))
        structure, _, _ = self.active_structure()
        self.rides.missed_months = [SEP]

        self.generate(structure, OCT)

        self.assertEqual(
            [line.discount_amount for line in self.charge_lines()], [Decimal("150.00")] * 2
        )


class CancelledInvoiceTests(ChargeTestCase):
    def test_cancel_then_regenerate_bills_again_once(self) -> None:
        structure, _, _ = self.active_structure()
        self.generate(structure)
        first = self.invoice()
        self.cancel(first)
        self.assertEqual(self.charges()[0].status, StudentChargeStatus.PENDING)

        self.generate(structure)
        self.generate(structure)

        (charge,) = self.charges()
        (line,) = self.charge_lines(fee_invoice=self.invoice())
        self.assertNotEqual(self.invoice().pk, first.pk)
        self.assertEqual(charge.status, StudentChargeStatus.INVOICED)
        self.assertEqual(line.source_id, charge.pk)

    def test_a_released_charge_is_rebilled_at_the_new_price(self) -> None:
        structure, _, _ = self.active_structure()
        self.generate(structure)
        self.cancel(self.invoice())
        self.rides.price = Decimal("3500.00")

        self.generate(structure)

        (charge,) = self.charges()
        self.assertEqual(charge.amount, Decimal("3500.00"))
        self.assertEqual(self.invoice().subtotal, Decimal("4500.00"))

    def test_cancelling_one_invoice_leaves_other_charges_invoiced(self) -> None:
        self.rides.add(self.students[1])
        structure, _, _ = self.active_structure()
        self.generate(structure)

        self.cancel(self.invoice())

        (other,) = self.charges(student=self.students[1])
        self.assertEqual(other.status, StudentChargeStatus.INVOICED)


class ChargeServiceTests(ChargeTestCase):
    def raise_for_student(self, **overrides) -> StudentCharge:
        with tenant_context(self.tenant.id):
            return raise_charge(
                self, student=self.student, fee_head=self.transport_head, **overrides
            )

    def test_raising_a_pending_charge_again_reprices_it(self) -> None:
        reference = uuid.uuid4()
        first = self.raise_for_student(reference=reference)

        again = self.raise_for_student(reference=reference, amount=Decimal("1500.00"))

        self.assertEqual(again.pk, first.pk)
        self.assertEqual([charge.amount for charge in self.charges()], [Decimal("1500.00")])

    def test_raising_an_invoiced_charge_again_returns_it_unedited(self) -> None:
        reference = uuid.uuid4()
        first = self.raise_for_student(reference=reference)
        with tenant_context(self.tenant.id):
            StudentCharge.objects.update(status=StudentChargeStatus.INVOICED)

        again = self.raise_for_student(reference=reference, amount=Decimal("1500.00"))

        self.assertEqual((again.pk, again.amount), (first.pk, RIDE_PRICE))
        self.assertEqual([charge.amount for charge in self.charges()], [RIDE_PRICE])

    def test_a_canceled_charge_may_be_raised_again(self) -> None:
        reference = uuid.uuid4()
        first = self.raise_for_student(reference=reference)
        with tenant_context(self.tenant.id):
            services.cancel_pending_charge(charge=first, actor_id=self.user.pk)

        again = self.raise_for_student(reference=reference)

        self.assertNotEqual(again.pk, first.pk)
        self.assertEqual(again.status, StudentChargeStatus.PENDING)

    def test_an_invoiced_charge_cannot_be_canceled(self) -> None:
        charge = self.raise_for_student()
        with tenant_context(self.tenant.id):
            StudentCharge.objects.update(status=StudentChargeStatus.INVOICED)

            with self.assertRaises(DomainRuleViolation):
                services.cancel_pending_charge(charge=charge, actor_id=self.user.pk)

    def test_bad_charges_are_refused(self) -> None:
        cases = {
            "amount": {"amount": ZERO},
            "unit_amount": {"unit_amount": Decimal("99999999999.00")},
            "period_start": {"period_start": datetime.date(2026, 9, 2)},
            "period_end": {"period_end": datetime.date(2026, 10, 1)},
            "fee_head": {"fee_head_id": uuid.uuid4()},
        }
        for field, overrides in cases.items():
            with self.subTest(field), self.assertRaises(DomainRuleViolation) as caught:
                self.raise_for_student(**overrides)
            self.assertIn(field, caught.exception.detail)
        self.assertEqual(self.charges(), [])

    def test_the_database_refuses_a_second_live_charge_for_one_month(self) -> None:
        charge = self.raise_for_student()

        with (
            tenant_context(self.tenant.id),
            self.assertRaises(IntegrityError),
            transaction.atomic(),
        ):
            StudentCharge.objects.create(
                tenant_id=self.tenant.pk,
                student=self.student,
                academic_session=self.session,
                fee_head=self.transport_head,
                description="Again",
                unit_amount=RIDE_PRICE,
                amount=RIDE_PRICE,
                period_start=SEP,
                period_end=datetime.date(2026, 9, 30),
                source_module=charge.source_module,
                source_reference=charge.source_reference,
            )

    def test_charges_for_source_leaves_out_canceled_ones(self) -> None:
        reference, other = uuid.uuid4(), uuid.uuid4()
        live = self.raise_for_student(reference=reference)
        october = self.raise_for_student(
            reference=reference, period_start=OCT, period_end=datetime.date(2026, 10, 31)
        )
        self.raise_for_student(reference=other)
        with tenant_context(self.tenant.id):
            services.cancel_pending_charge(charge=october, actor_id=self.user.pk)

            found = services.charges_for_source(
                source_module=SOURCE_MODULE, source_references=[reference]
            )
            self.assertEqual([charge.pk for charge in found], [live.pk])
            elsewhere = services.charges_for_source(
                source_module="hostel", source_references=[reference]
            )
            self.assertFalse(elsewhere.exists())

    def test_head_with_a_charge_cannot_be_deleted(self) -> None:
        self.raise_for_student()

        response = self.client.delete(f"/api/v1/fee-heads/{self.transport_head.pk}")

        self.assertEqual(response.status_code, 422, response.content)

    def test_student_charges_are_tenant_isolated(self) -> None:
        self.raise_for_student()
        other = TenantFactory()

        with tenant_context(other.id):
            self.assertEqual(StudentCharge.all_tenants.count(), 0)
        # The control: the same unfiltered read finds it for its own school.
        with tenant_context(self.tenant.id):
            self.assertEqual(StudentCharge.all_tenants.count(), 1)


class InvoicedMonthsTests(ChargeTestCase):
    """Which months a source may still catch up: those the student was really invoiced for."""

    def months(self, *, before=datetime.date(2027, 1, 1)) -> dict:
        with tenant_context(self.tenant.id):
            return services.invoiced_months(
                student_ids=[self.student.pk], session_id=self.session.pk, before=before
            )

    def test_only_months_with_a_live_invoice_are_returned(self) -> None:
        structure, _, _ = self.active_structure()
        self.generate(structure, SEP)
        self.generate(structure, datetime.date(2026, 11, 1))
        september = self.invoice(period_label="2026-09")
        november = self.invoice(period_label="2026-11")

        # October was never invoiced (a holiday month), so it is absent.
        self.assertEqual(
            self.months(),
            {
                self.student.pk: {
                    SEP: september.created_at,
                    datetime.date(2026, 11, 1): november.created_at,
                }
            },
        )

        self.cancel(september)

        self.assertEqual(list(self.months()[self.student.pk]), [datetime.date(2026, 11, 1)])

    def test_before_is_exclusive(self) -> None:
        structure, _, _ = self.active_structure()
        self.generate(structure, SEP)
        self.generate(structure, OCT)

        self.assertEqual(list(self.months(before=OCT)[self.student.pk]), [SEP])

    def test_a_renamed_term_still_covers_its_months(self) -> None:
        structure, _, _ = self.active_structure()
        self.generate(structure, None, term=self.term)
        with tenant_context(self.tenant.id):
            self.term.name = "Autumn"
            self.term.save()

        self.assertEqual(
            [month.month for month in sorted(self.months()[self.student.pk])], [4, 5, 6, 7, 8]
        )

    def test_the_latest_invoice_of_a_month_counts(self) -> None:
        """A ride the last invoice of the month already saw must not be billed again later."""
        tuition, _, _ = self.active_structure(name="Tuition")
        lab, _, _ = self.active_structure(name="Lab")
        self.generate(tuition)
        self.generate(lab)
        latest = self.invoice(fee_structure=lab)

        self.assertEqual(self.months(), {self.student.pk: {SEP: latest.created_at}})

    def test_an_invoice_with_no_period_covers_no_month(self) -> None:
        with tenant_context(self.tenant.id):
            FeeInvoiceFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                period_label="2026-09",
            )

        self.assertEqual(self.months(), {})

    def test_the_query_count_does_not_grow_with_students(self) -> None:
        structure, _, _ = self.active_structure()
        self.generate(structure)

        with tenant_context(self.tenant.id), self.assertNumQueries(1):
            found = services.invoiced_months(
                student_ids=[student.pk for student in self.students],
                session_id=self.session.pk,
                before=OCT,
            )

        self.assertEqual(len(found), 3)


class MonthHelperTests(SimpleTestCase):
    def test_month_starts_cover_part_months_at_both_ends(self) -> None:
        self.assertEqual(
            invoicing.month_starts(datetime.date(2026, 11, 15), datetime.date(2027, 1, 3)),
            [
                datetime.date(2026, 11, 1),
                datetime.date(2026, 12, 1),
                datetime.date(2027, 1, 1),
            ],
        )

    def test_month_end_of_a_leap_february(self) -> None:
        self.assertEqual(invoicing.month_end(datetime.date(2028, 2, 1)), datetime.date(2028, 2, 29))


class ChargeQueryCountTests(ChargeTestCase):
    def test_a_run_reads_and_marks_its_charges_in_two_queries(self) -> None:
        """One locked read and one update, however many riders the run bills."""
        structure, _, _ = self.active_structure()
        with tenant_context(self.tenant.id):
            raised = [
                raise_charge(self, student=student, fee_head=self.transport_head).pk
                for student in self.students
            ]
        isolate_charge_sources(self)
        register_charge_source(lambda run: raised)

        with CaptureQueriesContext(connection) as queries:
            self.generate(structure)

        self.assertEqual(len(self.charge_lines()), 3)
        touching = [
            query["sql"] for query in queries if '"student_charges"' in query["sql"].split("SET")[0]
        ]
        self.assertEqual(len(touching), 2, touching)

    def test_a_run_locks_its_students_by_id_before_it_writes(self) -> None:
        """The order every change to a student takes, so an exit cannot deadlock with a run."""
        structure, _, _ = self.active_structure()

        with CaptureQueriesContext(connection) as queries:
            self.generate(structure)

        statements = [query["sql"] for query in queries]
        locks = [
            index
            for index, sql in enumerate(statements)
            if 'FROM "students"' in sql and "FOR NO KEY UPDATE" in sql
        ]
        writes = [i for i, sql in enumerate(statements) if sql.startswith(("INSERT", "UPDATE"))]
        self.assertEqual(len(locks), 1)
        turns = [i for i, sql in enumerate(statements) if "pg_advisory_xact_lock" in sql]
        self.assertLess(turns[0], locks[0])
        self.assertLess(locks[0], writes[0])
        # Django orders a lone selected column by its position, so the column is checked too.
        lock = statements[locks[0]]
        self.assertTrue(lock.startswith('SELECT "students"."id" AS "pk" FROM'), lock)
        self.assertIn("ORDER BY 1 ASC", lock)


class RaiseManyChargesTests(ChargeTestCase):
    """What a source uses to charge a whole cohort."""

    def draft(self, student, **overrides) -> services.ChargeDraft:
        values = {
            "student_id": student.pk,
            "academic_session_id": self.session.pk,
            "fee_head_id": self.transport_head.pk,
            "description": "Bus, September 2026",
            "unit_amount": RIDE_PRICE,
            "amount": RIDE_PRICE,
            "period_start": SEP,
            "period_end": datetime.date(2026, 9, 30),
            "source_module": SOURCE_MODULE,
            "source_reference": student.pk,
            **overrides,
        }
        return services.ChargeDraft(**values)

    def raise_all(self, *drafts: services.ChargeDraft) -> list[StudentCharge]:
        with tenant_context(self.tenant.id):
            return services.raise_student_charges(
                tenant_id=self.tenant.pk, drafts=drafts, actor_id=self.user.pk
            )

    def test_new_pending_and_settled_charges_are_told_apart(self) -> None:
        new, pending, waived = self.students
        first = self.raise_all(self.draft(pending), self.draft(waived))
        with tenant_context(self.tenant.id):
            services.waive_student_charge(charge=first[1], reason="x", actor_id=self.user.pk)
        half = Decimal("1500.00")

        raised = self.raise_all(
            *(self.draft(student, amount=half) for student in (waived, new, pending))
        )

        self.assertEqual(
            [(charge.student_id, charge.amount, charge.status) for charge in raised],
            [
                (waived.pk, RIDE_PRICE, StudentChargeStatus.WAIVED),
                (new.pk, half, StudentChargeStatus.PENDING),
                (pending.pk, half, StudentChargeStatus.PENDING),
            ],
        )
        self.assertEqual(
            {charge.pk: charge.amount for charge in self.charges()},
            {charge.pk: charge.amount for charge in raised},
        )

    def test_a_covered_charge_is_kept_at_zero_until_it_is_owed_again(self) -> None:
        with self.assertRaises(DomainRuleViolation):
            self.raise_all(self.draft(self.student, covered=True))
        (charge,) = self.raise_all(self.draft(self.student, amount=ZERO, covered=True))
        self.assertEqual((charge.status, charge.amount), (StudentChargeStatus.COVERED, ZERO))

        (again,) = self.raise_all(self.draft(self.student))

        self.assertEqual(
            (again.pk, again.status, again.amount),
            (charge.pk, StudentChargeStatus.PENDING, RIDE_PRICE),
        )
        (stored,) = self.charges()
        self.assertEqual((stored.status, stored.amount), (again.status, again.amount))

    def test_waiving_a_covered_charge_says_another_charge_pays_for_it(self) -> None:
        (charge,) = self.raise_all(self.draft(self.student, amount=ZERO, covered=True))

        with (
            tenant_context(self.tenant.id),
            self.assertRaisesMessage(DomainRuleViolation, "already pays for this one"),
        ):
            services.waive_student_charge(charge=charge, reason="x", actor_id=self.user.pk)

        self.assertEqual(self.charges()[0].status, StudentChargeStatus.COVERED)

    def test_the_query_count_does_not_grow_with_the_charges(self) -> None:
        with CaptureQueriesContext(connection) as one:
            self.raise_all(self.draft(self.student))
        with CaptureQueriesContext(connection) as three:
            self.raise_all(
                *(
                    self.draft(student, period_start=OCT, period_end=OCT)
                    for student in self.students
                )
            )

        self.assertEqual(len(three), len(one))

    def test_canceling_many_leaves_settled_charges_alone(self) -> None:
        raised = self.raise_all(*(self.draft(student) for student in self.students))
        with tenant_context(self.tenant.id):
            services.waive_student_charge(charge=raised[0], reason="x", actor_id=self.user.pk)

            services.cancel_pending_charges(
                charge_ids=[charge.pk for charge in raised[:2]], actor_id=self.user.pk
            )

        statuses = {charge.student_id: charge.status for charge in self.charges()}
        self.assertEqual(
            [statuses[student.pk] for student in self.students],
            [
                StudentChargeStatus.WAIVED,
                StudentChargeStatus.CANCELED,
                StudentChargeStatus.PENDING,
            ],
        )


class SimultaneousRunTests(LockWaitMixin, TransactionTestCase):
    """Two runs at once, each on its own connection (L30)."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
            self.session = AcademicSessionFactory(
                tenant=self.tenant, start_date=SESSION_START, end_date=SESSION_END
            )
            school_class = ClassFactory(tenant=self.tenant, level=8)
            self.student = StudentFactory(tenant=self.tenant, campus=campus)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                school_class=school_class,
                section=SectionFactory(
                    tenant=self.tenant, school_class=school_class, campus=campus
                ),
                enrollment_date=SESSION_START,
            )
            self.head = FeeHeadFactory(
                tenant=self.tenant,
                ledger_account=LedgerAccountFactory(tenant=self.tenant, code="4200"),
            )
            self.structures = [self.structure(name) for name in ("Tuition", "Lab")]
        self.rides = FakeRides(fee_head_id=self.head.pk)
        self.rides.add(self.student)
        isolate_charge_sources(self)
        register_charge_source(self.rides)

    def structure(self, name: str):
        structure = FeeStructureFactory(
            tenant=self.tenant,
            academic_session=self.session,
            status=FeeStructureStatus.ACTIVE,
            name=name,
        )
        FeeScheduleFactory(tenant=self.tenant, fee_structure=structure, fee_head=self.head)
        return structure

    def generate(self, structure) -> dict:
        return services.generate_invoices(
            structure=structure, period_start=SEP, actor_id=None, tenant_id=self.tenant.pk
        )

    def test_two_structures_run_together_charge_once(self) -> None:
        tuition, lab = self.structures
        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                with CaptureQueriesContext(connection) as captured:
                    self.generate(tuition)
                contending = pool.submit(call_in_thread, self.tenant.id, lambda: self.generate(lab))
                self.wait_until_blocked(contending)
            second = contending.result(timeout=LOCK_WAIT_SECONDS)

        # The student rows would make these two wait as well; runs of other students need the turn.
        statements = [query["sql"] for query in captured]
        turn = next(i for i, sql in enumerate(statements) if "pg_advisory_xact_lock" in sql)
        rows = next(i for i, sql in enumerate(statements) if "FOR NO KEY UPDATE" in sql)
        self.assertLess(turn, rows)

        self.assertEqual(second["issued"], 1)
        with tenant_atomic(self.tenant.id):
            lines = FeeInvoiceLine.objects.filter(source_type=InvoiceLineSource.CHARGE)
            self.assertEqual(lines.aggregate(total=Sum("amount"))["total"], RIDE_PRICE)
            self.assertEqual(StudentCharge.objects.count(), 1)

    def test_a_waiver_waits_for_the_run_and_is_then_refused(self) -> None:
        with tenant_atomic(self.tenant.id):
            charge = services.raise_student_charge(
                tenant_id=self.tenant.pk,
                student_id=self.student.pk,
                academic_session_id=self.session.pk,
                fee_head_id=self.head.pk,
                description="Bus",
                unit_amount=RIDE_PRICE,
                amount=RIDE_PRICE,
                period_start=SEP,
                period_end=datetime.date(2026, 9, 30),
                source_module=SOURCE_MODULE,
                source_reference=self.rides.references[self.student.pk],
                actor_id=None,
            )
        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                self.generate(self.structures[0])
                contending = pool.submit(
                    call_in_thread,
                    self.tenant.id,
                    lambda: services.waive_student_charge(
                        charge=charge, reason="Goodwill", actor_id=uuid.uuid4()
                    ),
                )
                self.wait_until_blocked(contending)
            with self.assertRaises(DomainRuleViolation):
                contending.result(timeout=LOCK_WAIT_SECONDS)
