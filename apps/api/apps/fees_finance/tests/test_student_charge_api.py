"""`/student-charges`, `:waive` and `/students/{id}:invoice-charges` (ADR-0052)."""

from __future__ import annotations

import datetime
from decimal import Decimal
from unittest import mock

from apps.fees_finance import services
from apps.fees_finance.models import (
    FeeInvoice,
    GrantValueType,
    InvoiceStatus,
    StudentChargeStatus,
)
from apps.fees_finance.tests.charge_base import (
    OCT,
    RIDE_PRICE,
    SEP,
    ChargeTestCase,
    raise_charge,
)
from apps.fees_finance.tests.factories import (
    CampusFactory,
    DiscountFactory,
    FineFactory,
    StudentFactory,
    UserFactory,
    authenticate,
    fine_head,
    grant,
)
from apps.school_organization.tests.factories import grant_default_role
from apps.student_management.models import EnrollmentStatus
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.rbac.registry import registry
from core.tenancy.context import tenant_context

CHARGES = "/api/v1/student-charges"
SEP_END = datetime.date(2026, 9, 30)


class ChargeApiTestCase(ChargeTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.charge = raise_charge(
                self,
                student=self.student,
                fee_head=self.transport_head,
                reference=self.rides.references[self.student.pk],
            )

    def waive(self, reason: str = "Bus did not run", charge=None):
        charge = charge or self.charge
        return self.client.post(f"{CHARGES}/{charge.pk}:waive", {"reason": reason}, format="json")

    def sign_in(self, *keys: str, **scope):
        user = UserFactory(tenant=self.tenant)
        grant(user, *keys, **scope)
        authenticate(self.client, user)
        return user


class ChargeListTests(ChargeApiTestCase):
    def test_a_charge_lists_with_its_student_head_and_month(self) -> None:
        (row,) = self.client.get(CHARGES).json()["data"]

        self.assertEqual(row["id"], str(self.charge.pk))
        self.assertEqual(row["student"], str(self.student.pk))
        self.assertEqual(row["student_name"], f"{self.student.first_name} {self.student.last_name}")
        self.assertEqual(row["fee_head_code"], self.transport_head.code)
        self.assertEqual((row["unit_amount"], row["amount"]), ("3000.00", "3000.00"))
        self.assertEqual((row["period_start"], row["period_end"]), ("2026-09-01", "2026-09-30"))
        self.assertEqual((row["source_module"], row["status"]), ("fake_rides", "pending"))

    def test_the_filters_narrow_the_list(self) -> None:
        with tenant_context(self.tenant.id):
            other = raise_charge(
                self,
                student=self.students[1],
                fee_head=self.transport_head,
                source_module="hostel",
            )
            services.waive_student_charge(charge=other, reason="x", actor_id=self.user.pk)
        cases = {
            f"student_id={self.student.pk}": self.charge,
            f"student_id={self.students[1].pk}": other,
            "status=pending": self.charge,
            "status=waived": other,
            "source_module=hostel": other,
        }

        for query, expected in cases.items():
            with self.subTest(query):
                rows = self.client.get(f"{CHARGES}?{query}").json()["data"]
                self.assertEqual([row["id"] for row in rows], [str(expected.pk)])

    def test_the_view_key_is_required(self) -> None:
        self.sign_in("fees.invoice.view", "fees.fine.view")

        self.assertEqual(self.client.get(CHARGES).status_code, 403)

    def test_a_campus_role_sees_only_its_campus(self) -> None:
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        self.sign_in("fees.charge.view", scope=RecordScope.CAMPUS, scope_ref=other_campus.pk)
        self.assertEqual(self.client.get(CHARGES).json()["data"], [])

        self.sign_in("fees.charge.view", scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        self.assertEqual(len(self.client.get(CHARGES).json()["data"]), 1)

    def test_the_keys_belong_to_the_accountant_and_the_owner(self) -> None:
        roles = {spec.key: set(spec.default_roles) for spec in registry.for_module("fees")}

        self.assertEqual(roles["fees.charge.view"], {"accountant", "school_owner"})
        self.assertEqual(roles["fees.charge.waive"], {"accountant", "school_owner"})


class WaiveChargeTests(ChargeApiTestCase):
    def test_waiving_records_who_and_why(self) -> None:
        response = self.waive()

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"]["status"], "waived")
        (charge,) = self.charges()
        self.assertEqual(charge.waived_by, self.user.pk)
        self.assertEqual(charge.waived_reason, "Bus did not run")
        entry = AuditLog.objects.get(resource_id=charge.pk)
        self.assertEqual(entry.before["status"], "pending")
        self.assertEqual(entry.after["status"], "waived")
        self.assertEqual(entry.after["amount"], "3000.00")

    def test_waived_charge_is_not_raised_again(self) -> None:
        self.waive()
        structure, _, _ = self.active_structure()

        self.generate(structure)

        self.assertEqual(self.charge_lines(), [])
        self.assertEqual(
            [(charge.pk, charge.status) for charge in self.charges()],
            [(self.charge.pk, StudentChargeStatus.WAIVED)],
        )

    def test_waive_needs_reason_and_pending(self) -> None:
        self.assertEqual(self.waive(reason="   ").status_code, 400)
        structure, _, _ = self.active_structure()
        self.generate(structure)

        response = self.waive()

        self.assertEqual(response.status_code, 422, response.content)
        (charge,) = self.charges()
        self.assertEqual(charge.status, StudentChargeStatus.INVOICED)

    def test_transport_manager_cannot_waive(self) -> None:
        manager = UserFactory(tenant=self.tenant)
        grant_default_role(manager, "transport_manager")
        authenticate(self.client, manager)

        self.assertEqual(self.waive().status_code, 403)
        self.assertEqual(self.charges()[0].status, StudentChargeStatus.PENDING)

    def test_viewing_charges_does_not_allow_waiving(self) -> None:
        self.sign_in("fees.charge.view")

        self.assertEqual(self.waive().status_code, 403)


class InvoiceChargesTests(ChargeTestCase):
    def bill_now(
        self, student=None, *, through: datetime.date = SEP_END, key: str | None = "bill-1"
    ):
        headers = {"HTTP_IDEMPOTENCY_KEY": key} if key else {}
        return self.client.post(
            f"/api/v1/students/{(student or self.student).pk}:invoice-charges",
            {"academic_session": str(self.session.pk), "through": through.isoformat()},
            format="json",
            **headers,
        )

    def test_rider_added_after_last_run_is_billed(self) -> None:
        response = self.bill_now()

        self.assertEqual(response.status_code, 201, response.content)
        invoice = self.invoice()
        (line,) = self.charge_lines(fee_invoice=invoice)
        today = self.tenant.local_date()
        self.assertEqual(response.json()["data"]["id"], str(invoice.pk))
        self.assertIsNone(invoice.fee_structure_id)
        self.assertEqual(invoice.period_label, f"Charges {invoice.invoice_no}")
        self.assertEqual(invoice.status, InvoiceStatus.ISSUED)
        self.assertEqual((invoice.balance_due, line.amount), (RIDE_PRICE, RIDE_PRICE))
        self.assertEqual(invoice.student_enrollment_id, self.enrollments[0].pk)
        self.assertEqual((invoice.issue_date, invoice.due_date), (today, max(today, SEP_END)))
        self.assertEqual((invoice.period_start, invoice.period_end), (SEP, SEP_END))
        self.assertEqual(self.charges()[0].status, StudentChargeStatus.INVOICED)
        (run,) = self.rides.runs
        self.assertEqual((run.student_ids, run.window), ((self.student.pk,), (SEP, SEP_END)))

    def test_leaver_is_billed_for_days_ridden(self) -> None:
        with tenant_context(self.tenant.id):
            enrollment = self.enrollments[0]
            enrollment.status = EnrollmentStatus.WITHDRAWN
            enrollment.end_date = datetime.date(2026, 9, 15)
            enrollment.save()
        structure, _, _ = self.active_structure()
        self.generate(structure)
        self.assertEqual(self.charge_lines(), [])
        self.rides.price = Decimal("1500.00")

        response = self.bill_now()

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(self.invoice().balance_due, Decimal("1500.00"))

    def test_bill_now_then_monthly_run_does_not_repeat_charge(self) -> None:
        self.bill_now()
        structure, _, _ = self.active_structure()

        self.generate(structure)

        self.assertEqual(len(self.charge_lines()), 1)
        self.assertEqual(self.invoice(fee_structure=structure).balance_due, Decimal("1000.00"))

    def test_nothing_owed_creates_no_invoice(self) -> None:
        response = self.bill_now(self.students[1])

        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(response.json()["data"])
        with tenant_context(self.tenant.id):
            self.assertEqual(FeeInvoice.objects.count(), 0)

    def test_a_pending_fine_waits_for_the_next_run(self) -> None:
        head = fine_head(self.tenant, self.fine_income)
        with tenant_context(self.tenant.id):
            FineFactory(tenant=self.tenant, student=self.student, fee_head=head)

        self.bill_now()

        self.assertEqual(self.invoice().fine_total, Decimal("0.00"))

    def test_a_fixed_discount_is_not_given_twice_in_a_month(self) -> None:
        with tenant_context(self.tenant.id):
            DiscountFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                discount_type=GrantValueType.FIXED,
                value=Decimal("500.00"),
            )

        self.bill_now()

        self.assertEqual(self.invoice().discount_total, Decimal("0.00"))

    def test_same_key_creates_one_invoice(self) -> None:
        first = self.bill_now()
        second = self.bill_now()

        self.assertEqual((first.status_code, second.status_code), (201, 201))
        self.assertEqual(first.json()["data"]["id"], second.json()["data"]["id"])
        with tenant_context(self.tenant.id):
            self.assertEqual(FeeInvoice.objects.count(), 1)

    def test_the_family_is_notified_once_the_invoice_is_saved(self) -> None:
        with (
            mock.patch("apps.fees_finance.views.notify_invoice_issued.delay") as notify,
            self.captureOnCommitCallbacks(execute=True),
        ):
            self.bill_now()
            notify.assert_not_called()

        notify.assert_called_once_with(
            tenant_id=str(self.tenant.pk), invoice_id=str(self.invoice().pk)
        )

    def test_the_idempotency_key_is_required(self) -> None:
        response = self.bill_now(key=None)

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["error"]["code"], "idempotency_key_required")

    def test_a_month_outside_the_session_is_refused(self) -> None:
        response = self.bill_now(through=datetime.date(2028, 5, 1))

        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(self.rides.runs, [])

    def test_cancelling_it_frees_the_charge_for_the_next_run(self) -> None:
        self.bill_now()
        self.cancel(self.invoice())
        structure, _, _ = self.active_structure()

        self.generate(structure)

        self.assertEqual(self.invoice().balance_due, Decimal("4000.00"))

    def test_the_invoice_create_key_is_required(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        grant(reader, "fees.invoice.view", "fees.charge.view", "fees.charge.waive")
        authenticate(self.client, reader)

        self.assertEqual(self.bill_now().status_code, 403)

    def test_a_student_of_another_campus_is_not_found(self) -> None:
        clerk = UserFactory(tenant=self.tenant)
        keys = ("fees.invoice.view", "fees.invoice.create")
        grant(clerk, *keys, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, clerk)
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
            stranger = StudentFactory(tenant=self.tenant, campus=elsewhere)
        self.rides.add(stranger)

        self.assertEqual(self.bill_now(stranger).status_code, 404)
        self.assertEqual(self.bill_now().status_code, 201)

    def test_the_new_invoice_counts_as_the_month_billed(self) -> None:
        self.bill_now()

        with tenant_context(self.tenant.id):
            months = services.invoiced_months(
                student_ids=[self.student.pk], session_id=self.session.pk, before=OCT
            )

        self.assertEqual(months, {self.student.pk: {SEP: self.invoice().created_at}})
