"""Fines other modules raise through `raise_fine`, and the state they read back.

Every invoice here moves through the real services (generate, pay, refund, cancel), because
`with_fine_state` is only right if it follows what those services store.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Callable
from decimal import Decimal

from django.test import TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.fees_finance import services
from apps.fees_finance.models import (
    FeeInvoice,
    FeeInvoiceLine,
    FeeStructureStatus,
    Fine,
    FineStatus,
    FineType,
    InvoiceLineSource,
    InvoiceStatus,
    Payment,
    PaymentMethod,
)
from apps.fees_finance.tests.base import (
    FEATURE,
    SESSION_END,
    SESSION_START,
    FeesFinanceAPITestCase,
)
from apps.fees_finance.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    FeeHeadFactory,
    FeeScheduleFactory,
    FeeStructureFactory,
    FineFactory,
    SectionFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    fine_head,
    grant,
)
from apps.student_management.models import Student
from core.api.exceptions import Conflict, DomainRuleViolation
from core.audit.models import AuditLog
from core.money import MONEY_MAX
from core.tenancy.context import tenant_atomic, tenant_context
from core.tenancy.tests.concurrency import RaceMixin

SEP = datetime.date(2026, 9, 1)
SOURCE_MODULE = "library"
AMOUNT = Decimal("250.00")


class ModuleFineTestCase(FeesFinanceAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.head = fine_head(self.tenant, self.fine_income)
        self.source_reference = uuid.uuid4()

    def raise_fine(self, **overrides) -> Fine:
        charge = {
            "student_id": self.student.pk,
            "fee_head_id": self.head.pk,
            "fine_type": FineType.LIBRARY,
            "amount": AMOUNT,
            "reason": "Overdue library book",
            "source_module": SOURCE_MODULE,
            "source_reference": self.source_reference,
            "actor_id": self.user.pk,
            **overrides,
        }
        with tenant_context(self.tenant.id):
            return services.raise_fine(**charge)

    def hand_raised_fine(self, **fields) -> Fine:
        with tenant_context(self.tenant.id):
            return FineFactory(
                tenant=self.tenant, student=self.student, fee_head=self.head, **fields
            )

    def bill(self, structure) -> FeeInvoice:
        """Run generation and return the student's current invoice."""
        with tenant_context(self.tenant.id):
            services.generate_invoices(
                structure=structure,
                period_start=SEP,
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
            )
            return FeeInvoice.objects.exclude(status=InvoiceStatus.CANCELED).get(
                student=self.student
            )

    def cancel(self, invoice: FeeInvoice) -> None:
        with tenant_context(self.tenant.id):
            services.cancel_invoice(
                invoice=invoice, reason="Billed by mistake", actor_id=self.user.pk
            )

    def pay(self, invoice: FeeInvoice, amount: Decimal) -> Payment:
        with tenant_context(self.tenant.id):
            return services.record_payment(
                invoice=invoice,
                amount=amount,
                method=PaymentMethod.CASH,
                reference_no=None,
                gateway_provider=None,
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
            )

    def refund(self, payment: Payment, amount: Decimal) -> None:
        approver = UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            refund = services.request_refund(
                payment=payment,
                amount=amount,
                reason="Charged in error",
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
            )
            services.decide_refund(refund=refund, approve=True, note=None, actor_id=approver.pk)
            services.process_refund(
                refund=refund,
                method=PaymentMethod.CASH,
                reference_no=None,
                actor_id=approver.pk,
            )

    def state_of(self, fine: Fine) -> str | None:
        with tenant_context(self.tenant.id):
            rows = services.with_fine_state(Fine.objects.filter(pk=fine.pk), fine_ref="pk")
            return rows.get().finance_state


class RaiseFineTests(ModuleFineTestCase):
    def assert_refused(self, field: str, **overrides) -> None:
        with self.assertRaises(DomainRuleViolation) as refusal:
            self.raise_fine(**overrides)
        self.assertEqual(set(refusal.exception.detail), {field})
        with tenant_context(self.tenant.id):
            self.assertFalse(Fine.objects.exists())

    def test_raise_fine_stores_a_pending_fine_with_its_source(self) -> None:
        fine = self.raise_fine(amount=Decimal("249.996"))

        fine.refresh_from_db()
        self.assertEqual(fine.status, FineStatus.PENDING)
        self.assertEqual(fine.amount, AMOUNT)
        self.assertEqual(fine.fine_type, FineType.LIBRARY)
        self.assertEqual(
            (fine.source_module, fine.source_reference), (SOURCE_MODULE, self.source_reference)
        )
        self.assertEqual(fine.created_by, self.user.pk)

    def test_raise_fine_twice_returns_one_row(self) -> None:
        first = self.raise_fine()
        # The same charge before rounding is still the same charge.
        second = self.raise_fine(amount=Decimal("250.004"))

        self.assertEqual(second.pk, first.pk)
        with tenant_context(self.tenant.id):
            self.assertEqual(Fine.objects.count(), 1)

    def test_raise_fine_with_different_amount_conflicts(self) -> None:
        self.raise_fine()

        with self.assertRaises(Conflict):
            self.raise_fine(amount=Decimal("300.00"))

    def test_raise_fine_with_different_student_or_head_conflicts(self) -> None:
        self.raise_fine()
        other_head = fine_head(self.tenant, self.fine_income)

        for override in (
            {"student_id": self.students[1].pk},
            {"fee_head_id": other_head.pk},
        ):
            with self.subTest(override=override), self.assertRaises(Conflict):
                self.raise_fine(**override)

    def test_repeat_call_never_revives_a_waived_fine(self) -> None:
        fine = self.raise_fine()
        with tenant_context(self.tenant.id):
            services.waive_fine(fine=fine, reason="Returned same day", actor_id=self.user.pk)

        repeated = self.raise_fine()

        self.assertEqual((repeated.pk, repeated.status), (fine.pk, FineStatus.WAIVED))

    def test_repeat_call_returns_the_fine_after_its_head_is_switched_off(self) -> None:
        fine = self.raise_fine()
        with tenant_context(self.tenant.id):
            self.head.is_active = False
            self.head.save(update_fields=["is_active"])

        self.assertEqual(self.raise_fine().pk, fine.pk)

    def test_wrong_category_head_refused(self) -> None:
        with tenant_context(self.tenant.id):
            tuition = FeeHeadFactory(tenant=self.tenant, ledger_account=self.fee_income)

        self.assert_refused("fee_head_id", fee_head_id=tuition.pk)

    def test_inactive_or_deleted_head_refused(self) -> None:
        for fields in ({"is_active": False}, {"deleted_at": timezone.now()}):
            head = fine_head(self.tenant, self.fine_income)
            with tenant_context(self.tenant.id):
                type(head).objects.filter(pk=head.pk).update(**fields)
            with self.subTest(fields=fields):
                self.assert_refused("fee_head_id", fee_head_id=head.pk)

    def test_amount_a_fine_cannot_hold_refused(self) -> None:
        for amount in (Decimal("0"), Decimal("-1"), Decimal("0.004"), MONEY_MAX + 1):
            with self.subTest(amount=amount):
                self.assert_refused("amount", amount=amount)

    def test_unknown_fine_type_refused(self) -> None:
        self.assert_refused("fine_type", fine_type="overdue")

    def test_blank_or_over_long_source_module_refused(self) -> None:
        for source_module in ("", "   ", "m" * 31):
            with self.subTest(source_module=source_module):
                self.assert_refused("source_module", source_module=source_module)

    def test_student_or_head_of_another_tenant_refused(self) -> None:
        other = TenantFactory()
        with tenant_context(other.id):
            stranger = StudentFactory(tenant=other, campus=CampusFactory(tenant=other))
            accounts = services.ensure_system_accounts(tenant_id=other.pk)
        foreign_head = fine_head(other, accounts["4100"])

        self.assert_refused("student_id", student_id=stranger.pk)
        self.assert_refused("fee_head_id", fee_head_id=foreign_head.pk)

    def test_deleted_student_refused(self) -> None:
        with tenant_context(self.tenant.id):
            Student.objects.filter(pk=self.student.pk).update(deleted_at=timezone.now())

        self.assert_refused("student_id")


class FineStateTests(ModuleFineTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.structure, _, _ = self.active_structure()
        self.fine = self.raise_fine()

    def test_state_follows_the_fine_until_it_is_billed(self) -> None:
        self.assertEqual(self.state_of(self.fine), services.FineState.PENDING)

        with tenant_context(self.tenant.id):
            services.waive_fine(fine=self.fine, reason="Goodwill", actor_id=self.user.pk)

        self.assertEqual(self.state_of(self.fine), services.FineState.WAIVED)

    def test_state_paid_when_invoice_settled(self) -> None:
        invoice = self.bill(self.structure)
        self.assertEqual(self.state_of(self.fine), services.FineState.INVOICED)

        self.pay(invoice, invoice.balance_due)

        self.assertEqual(self.state_of(self.fine), services.FineState.PAID)

    def test_partially_paid_invoice_is_not_paid(self) -> None:
        invoice = self.bill(self.structure)

        # More than the fine itself: finance settles invoices, not lines.
        self.pay(invoice, AMOUNT * 2)

        self.assertEqual(self.state_of(self.fine), services.FineState.INVOICED)

    def test_state_follows_invoice_cancellation_and_refund(self) -> None:
        self.cancel(self.bill(self.structure))
        self.assertEqual(self.state_of(self.fine), services.FineState.PENDING)

        # Its lines are now on two invoices; only the current one counts.
        invoice = self.bill(self.structure)
        self.assertEqual(self.state_of(self.fine), services.FineState.INVOICED)

        payment = self.pay(invoice, invoice.balance_due)
        self.assertEqual(self.state_of(self.fine), services.FineState.PAID)

        self.refund(payment, AMOUNT)
        self.assertEqual(self.state_of(self.fine), services.FineState.INVOICED)

    def test_another_line_of_a_settled_invoice_does_not_pay_the_fine(self) -> None:
        other_fine = self.raise_fine(student_id=self.students[1].pk, source_reference=uuid.uuid4())
        invoice = self.bill(self.structure)

        self.pay(invoice, invoice.balance_due)

        self.assertEqual(self.state_of(other_fine), services.FineState.INVOICED)

    def test_deleted_line_or_invoice_does_not_count_as_paid(self) -> None:
        invoice = self.bill(self.structure)
        self.pay(invoice, invoice.balance_due)

        with tenant_context(self.tenant.id):
            line = FeeInvoiceLine.objects.filter(
                source_type=InvoiceLineSource.FINE, source_id=self.fine.pk
            )
            stored_invoice = FeeInvoice.objects.filter(pk=invoice.pk)

        for name, rows in (("line", line), ("invoice", stored_invoice)):
            with self.subTest(deleted=name):
                with tenant_context(self.tenant.id):
                    rows.update(deleted_at=timezone.now())
                self.assertEqual(self.state_of(self.fine), services.FineState.INVOICED)
                with tenant_context(self.tenant.id):
                    rows.update(deleted_at=None)
                self.assertEqual(self.state_of(self.fine), services.FineState.PAID)

    def test_state_is_null_without_a_fine_and_for_another_tenants(self) -> None:
        other = TenantFactory()
        with tenant_context(other.id):
            accounts = services.ensure_system_accounts(tenant_id=other.pk)
            foreign_fine = FineFactory(
                tenant=other,
                student=StudentFactory(tenant=other, campus=CampusFactory(tenant=other)),
                fee_head=fine_head(other, accounts["4100"]),
            )

        # `source_reference` is a nullable UUID column, like the one a calling module has.
        for referenced, expected in (
            (None, None),
            (foreign_fine.pk, None),
            (self.fine.pk, services.FineState.PENDING),
        ):
            with self.subTest(referenced=referenced):
                holder = self.hand_raised_fine(source_reference=referenced)
                with tenant_context(self.tenant.id):
                    row = services.with_fine_state(
                        Fine.objects.filter(pk=holder.pk), fine_ref="source_reference"
                    ).get()
                self.assertEqual(row.finance_state, expected)

    def test_a_page_of_states_is_one_query(self) -> None:
        for student in self.students[1:]:
            self.raise_fine(student_id=student.pk, source_reference=uuid.uuid4())
        self.bill(self.structure)

        with tenant_context(self.tenant.id), self.assertNumQueries(1):
            states = [
                row.finance_state
                for row in services.with_fine_state(Fine.objects.all(), fine_ref="pk")
            ]

        self.assertEqual(states, [services.FineState.INVOICED] * 3)


class OpenFineInvoiceTests(ModuleFineTestCase):
    def open_invoices(self, *fines: Fine) -> dict:
        with tenant_context(self.tenant.id):
            return services.open_fine_invoices([fine.pk for fine in fines])

    def test_balance_follows_the_invoice_until_it_is_settled(self) -> None:
        structure, _, _ = self.active_structure()
        fine = self.raise_fine()
        self.assertEqual(self.open_invoices(fine), {})

        invoice = self.bill(structure)
        self.assertEqual(
            self.open_invoices(fine),
            {fine.pk: services.FineInvoice(invoice.invoice_no, invoice.balance_due)},
        )

        part = Decimal("100.00")
        remaining = invoice.balance_due - part
        self.pay(invoice, part)
        self.assertEqual(self.open_invoices(fine)[fine.pk].balance_due, remaining)

        invoice.refresh_from_db()
        self.pay(invoice, remaining)
        self.assertEqual(self.open_invoices(fine), {})

    def test_canceled_invoice_is_left_out(self) -> None:
        structure, _, _ = self.active_structure()
        fine = self.raise_fine()
        self.cancel(self.bill(structure))

        self.assertEqual(self.open_invoices(fine), {})

    def test_other_tenants_invoice_is_left_out(self) -> None:
        structure, _, _ = self.active_structure()
        fine = self.raise_fine()
        self.bill(structure)

        with tenant_context(TenantFactory().id):
            self.assertEqual(services.open_fine_invoices([fine.pk]), {})


class FineEditTests(ModuleFineTestCase):
    def patch(self, fine: Fine, **body):
        return self.client.patch(f"/api/v1/fines/{fine.pk}", body, format="json")

    def assert_edit_refused(self, fine: Fine) -> None:
        response = self.patch(fine, amount="10.00")

        self.assertEqual(response.status_code, 409, response.content)
        with tenant_context(self.tenant.id):
            fine.refresh_from_db()
        self.assertEqual(fine.amount, AMOUNT)

    def test_patch_invoiced_fine_returns_409(self) -> None:
        structure, _, _ = self.active_structure()
        fine = self.hand_raised_fine()
        self.bill(structure)

        self.assert_edit_refused(fine)

    def test_patch_waived_fine_returns_409(self) -> None:
        fine = self.hand_raised_fine()
        with tenant_context(self.tenant.id):
            services.waive_fine(fine=fine, reason="Goodwill", actor_id=self.user.pk)

        self.assert_edit_refused(fine)

    def test_patch_module_fine_returns_409(self) -> None:
        self.assert_edit_refused(self.raise_fine())

    def test_patch_pending_hand_raised_fine_saves_and_audits(self) -> None:
        fine = self.hand_raised_fine()

        response = self.patch(fine, amount="300.00")

        self.assertEqual(response.status_code, 200, response.content)
        with tenant_context(self.tenant.id):
            fine.refresh_from_db()
            entry = AuditLog.objects.get(tenant=self.tenant, action="update", resource_id=fine.pk)
        self.assertEqual(fine.amount, Decimal("300.00"))
        self.assertEqual(fine.updated_by, self.user.pk)
        self.assertEqual((entry.before["amount"], entry.after["amount"]), ("250.00", "300.00"))

    def test_source_fields_ignored_from_api(self) -> None:
        source = {"source_module": SOURCE_MODULE, "source_reference": str(uuid.uuid4())}
        created = self.client.post(
            "/api/v1/fines",
            {
                "student": str(self.student.pk),
                "fee_head": str(self.head.pk),
                "fine_type": FineType.LIBRARY,
                "amount": "250.00",
                "reason": "Overdue book",
                **source,
            },
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.content)
        with tenant_context(self.tenant.id):
            fine = Fine.objects.get(pk=created.json()["data"]["id"])
        self.assertEqual((fine.source_module, fine.source_reference), (None, None))

        patched = self.patch(fine, **source)

        self.assertEqual(patched.status_code, 200, patched.content)
        with tenant_context(self.tenant.id):
            fine.refresh_from_db()
        self.assertEqual((fine.source_module, fine.source_reference), (None, None))


class FineConcurrencyTests(RaceMixin, TransactionTestCase):
    """One transaction stays open here while a second one waits on another thread."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            accounts = services.ensure_system_accounts(tenant_id=self.tenant.pk)
            self.student = StudentFactory(
                tenant=self.tenant, campus=CampusFactory(tenant=self.tenant)
            )
            self.head = fine_head(self.tenant, accounts["4100"])
            self.tuition = FeeHeadFactory(tenant=self.tenant, ledger_account=accounts["4000"])

    def raising(self, source_reference: uuid.UUID, amount: Decimal) -> Callable[[], Fine]:
        return lambda: services.raise_fine(
            student_id=self.student.pk,
            fee_head_id=self.head.pk,
            fine_type=FineType.LIBRARY,
            amount=amount,
            reason="Overdue library book",
            source_module=SOURCE_MODULE,
            source_reference=source_reference,
            actor_id=self.user.pk,
        )

    def pending_fine(self) -> Fine:
        with tenant_atomic(self.tenant.id):
            return FineFactory(tenant=self.tenant, student=self.student, fee_head=self.head)

    def waiving(self, fine: Fine) -> Callable[[], Fine]:
        return lambda: services.waive_fine(fine=fine, reason="Goodwill", actor_id=self.user.pk)

    def test_simultaneous_calls_for_one_source_give_one_fine(self) -> None:
        source = uuid.uuid4()

        loser = self.race(self.raising(source, AMOUNT), self.raising(source, AMOUNT))

        with tenant_atomic(self.tenant.id):
            winner = Fine.objects.get(source_reference=source)
        self.assertEqual(loser, winner)

    def test_simultaneous_calls_with_different_amounts_conflict(self) -> None:
        source = uuid.uuid4()

        loser = self.race(self.raising(source, AMOUNT), self.raising(source, AMOUNT + 1))

        self.assertIsInstance(loser, Conflict)
        with tenant_atomic(self.tenant.id):
            self.assertEqual(Fine.objects.get(source_reference=source).amount, AMOUNT)

    def test_generation_waits_for_a_waiver_and_does_not_bill_the_fine(self) -> None:
        with tenant_atomic(self.tenant.id):
            session = AcademicSessionFactory(
                tenant=self.tenant,
                is_current=True,
                start_date=SESSION_START,
                end_date=SESSION_END,
            )
            school_class = ClassFactory(tenant=self.tenant, level=8)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=session,
                school_class=school_class,
                section=SectionFactory(
                    tenant=self.tenant, school_class=school_class, campus=self.student.campus
                ),
                enrollment_date=SESSION_START,
            )
            structure = FeeStructureFactory(
                tenant=self.tenant, academic_session=session, status=FeeStructureStatus.ACTIVE
            )
            FeeScheduleFactory(
                tenant=self.tenant,
                fee_structure=structure,
                fee_head=self.tuition,
                amount=Decimal("1000.00"),
                due_day=10,
            )
        fine = self.pending_fine()

        outcome = self.race(
            self.waiving(fine),
            lambda: services.generate_invoices(
                structure=structure,
                period_start=SEP,
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
            ),
        )

        self.assertEqual(outcome["issued"], 1)
        with tenant_atomic(self.tenant.id):
            fine.refresh_from_db()
            billed = FeeInvoiceLine.objects.filter(source_type=InvoiceLineSource.FINE)
            self.assertFalse(billed.exists())
        self.assertEqual(fine.status, FineStatus.WAIVED)

    def test_patch_waits_for_a_waiver_and_returns_409(self) -> None:
        fine = self.pending_fine()
        client = APIClient()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, FEATURE)
            grant(self.user, "fees.fine.view", "fees.fine.create")
            authenticate(client, self.user)

        response = self.race(
            self.waiving(fine),
            lambda: client.patch(f"/api/v1/fines/{fine.pk}", {"amount": "10.00"}, format="json"),
        )

        self.assertEqual(response.status_code, 409, response.content)
        with tenant_atomic(self.tenant.id):
            fine.refresh_from_db()
        self.assertEqual((fine.status, fine.amount), (FineStatus.WAIVED, AMOUNT))
