"""`POST /fee-invoices`: one student, the caller's own lines (ADR-0072)."""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Callable
from decimal import Decimal

from django.test import TransactionTestCase
from rest_framework.test import APIClient

from apps.fees_finance import services
from apps.fees_finance.models import (
    FeeInvoice,
    GrantValueType,
    InvoiceLineSource,
    InvoiceStatus,
    PaymentMethod,
)
from apps.fees_finance.tests.base import FEATURE, FeesFinanceAPITestCase
from apps.fees_finance.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    DiscountFactory,
    FeeHeadFactory,
    LedgerAccountFactory,
    StudentFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    fine_head,
    grant,
)
from apps.school_organization.models import SessionStatus
from apps.school_organization.tests.factories import grant_default_role
from apps.student_management.models import EnrollmentStatus
from core.audit.models import AuditLog
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_atomic, tenant_context
from core.tenancy.tests.concurrency import RaceMixin

URL = "/api/v1/fee-invoices"


class OneOffInvoiceTestCase(FeesFinanceAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.head = FeeHeadFactory(tenant=self.tenant, ledger_account=self.fee_income)
        grant(self.user, "students.student.view")
        self.due = self.tenant.local_date() + datetime.timedelta(days=10)

    def line(self, amount: str = "500.00", **overrides) -> dict:
        return {
            "fee_head": str(self.head.pk),
            "description": "Museum entry",
            "amount": amount,
            **overrides,
        }

    def body(self, **overrides) -> dict:
        return {
            "student": str(self.student.pk),
            "academic_session": str(self.session.pk),
            "title": "Museum trip",
            "due_date": self.due.isoformat(),
            "lines": [self.line()],
            **overrides,
        }

    def bill(self, *, key: str | None = None, **overrides):
        return self.client.post(
            URL,
            self.body(**overrides),
            format="json",
            HTTP_IDEMPOTENCY_KEY=key or uuid.uuid4().hex,
        )

    def fields(self, response, status: int = 422) -> list[str]:
        self.assertEqual(response.status_code, status, response.content)
        return [detail["field"] for detail in response.json()["error"]["details"]]

    def invoices(self) -> list[FeeInvoice]:
        with tenant_context(self.tenant.id):
            return list(FeeInvoice.objects.alive().prefetch_related("lines"))


class IssueTests(OneOffInvoiceTestCase):
    def test_two_lines_are_issued_as_one_numbered_invoice(self) -> None:
        response = self.bill(lines=[self.line("500.00"), self.line("250.50", description="Bus")])

        self.assertEqual(response.status_code, 201, response.content)
        (invoice,) = self.invoices()
        data = response.json()["data"]
        self.assertEqual((data["id"], data["invoice_no"]), (str(invoice.pk), invoice.invoice_no))
        self.assertTrue(invoice.invoice_no)
        self.assertEqual(invoice.status, InvoiceStatus.ISSUED)
        self.assertEqual(
            (invoice.subtotal, invoice.balance_due), (Decimal("750.50"), Decimal("750.50"))
        )
        self.assertEqual(
            (invoice.issue_date, invoice.due_date), (self.tenant.local_date(), self.due)
        )
        self.assertEqual(invoice.period_label, "Museum trip")
        self.assertIsNone(invoice.fee_structure_id)
        self.assertEqual(invoice.student_enrollment_id, self.enrollments[0].pk)
        self.assertEqual(
            {(line.description, line.amount, line.source_type) for line in invoice.lines.all()},
            {
                ("Museum entry", Decimal("500.00"), InvoiceLineSource.ADJUSTMENT),
                ("Bus", Decimal("250.50"), InvoiceLineSource.ADJUSTMENT),
            },
        )
        with tenant_context(self.tenant.id):
            audit = AuditLog.objects.get(resource_id=invoice.pk, action="create")
        self.assertEqual((audit.after["balance_due"], audit.after["line_count"]), ("750.50", 2))
        for typed in ("Museum trip", "Museum entry", self.student.first_name):
            self.assertNotIn(typed, str(audit.after))

    def test_no_month_reads_as_invoiced(self) -> None:
        """A charge source passes over a month it finds invoiced, and would lose its charge."""
        self.bill()

        with tenant_context(self.tenant.id):
            months = services.invoiced_months(
                student_ids=[self.student.pk],
                session_id=self.session.pk,
                before=datetime.date(2100, 1, 1),
            )
        self.assertEqual(months, {})

    def test_the_students_discount_does_not_apply(self) -> None:
        with tenant_context(self.tenant.id):
            DiscountFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                discount_type=GrantValueType.PERCENT,
                value=Decimal("50"),
                approved_by=self.user.pk,
            )

        self.assertEqual(self.bill().json()["data"]["balance_due"], "500.00")

    def test_a_leaver_can_be_billed_for_a_closed_session(self) -> None:
        with tenant_context(self.tenant.id):
            self.enrollments[0].status = EnrollmentStatus.WITHDRAWN
            self.enrollments[0].end_date = self.session.end_date
            self.enrollments[0].save()
            self.session.status = SessionStatus.CLOSED
            self.session.is_current = False
            self.session.save()

        response = self.bill(title="Balance from last year")

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(self.invoices()[0].student_enrollment_id, self.enrollments[0].pk)

    def test_the_family_is_told_and_the_invoice_can_be_paid(self) -> None:
        with self.captureOnCommitCallbacks(execute=True):
            self.bill()
        (invoice,) = self.invoices()

        with tenant_context(self.tenant.id):
            self.assertTrue(Notification.objects.filter(user_id=self.guardian_user.pk).exists())
        paid = self.client.post(
            "/api/v1/payments:record",
            {
                "fee_invoice": str(invoice.pk),
                "amount": "500.00",
                "method": PaymentMethod.CASH,
            },
            format="json",
            HTTP_IDEMPOTENCY_KEY=uuid.uuid4().hex,
        )

        self.assertEqual(paid.status_code, 201, paid.content)
        self.assertEqual(self.invoices()[0].status, InvoiceStatus.PAID)
        self.assertEqual(self.fields(self.bill()), ["title"], "a paid bill keeps its title")


class RepeatTests(OneOffInvoiceTestCase):
    def test_the_same_key_replays_the_first_answer(self) -> None:
        first = self.bill(key="trip-1")
        second = self.bill(key="trip-1")

        self.assertEqual(second.status_code, 201, second.content)
        self.assertEqual(second.json()["data"]["id"], first.json()["data"]["id"])
        self.assertEqual(len(self.invoices()), 1)

    def test_a_key_is_required(self) -> None:
        response = self.client.post(URL, self.body(), format="json")

        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.invoices(), [])

    def test_a_title_is_used_once_per_student_until_its_invoice_is_cancelled(self) -> None:
        self.bill()

        self.assertEqual(self.fields(self.bill()), ["title"])
        self.assertEqual(self.bill(title="Science fair").status_code, 201)
        self.assertEqual(self.bill(student=str(self.students[1].pk)).status_code, 201)

        with tenant_context(self.tenant.id):
            first = FeeInvoice.objects.get(student=self.student, period_label="Museum trip")
            services.cancel_invoice(invoice=first, reason="Wrong amount", actor_id=self.user.pk)
        self.assertEqual(self.bill().status_code, 201)


class RefusalTests(OneOffInvoiceTestCase):
    def test_each_unusable_head_is_named_on_its_own_line(self) -> None:
        with tenant_context(self.tenant.id):
            inactive = FeeHeadFactory(
                tenant=self.tenant, ledger_account=self.fee_income, is_active=False
            )
            archived = FeeHeadFactory(
                tenant=self.tenant,
                ledger_account=LedgerAccountFactory(
                    tenant=self.tenant, account_type="income", is_active=False
                ),
            )
        fine = fine_head(self.tenant, self.fine_income)
        cases = {
            "unknown": uuid.uuid4(),
            "inactive": inactive.pk,
            "fine": fine.pk,
            "archived account": archived.pk,
        }
        for name, head_id in cases.items():
            with self.subTest(name):
                response = self.bill(lines=[self.line(), self.line(fee_head=str(head_id))])

                self.assertEqual(self.fields(response), ["lines.1.fee_head"])
        self.assertEqual(self.invoices(), [])

    def test_a_bad_amount_is_named_the_same_way(self) -> None:
        for amount in ("0", "-5.00", "1.234"):
            with self.subTest(amount):
                response = self.bill(lines=[self.line(), self.line(amount)])

                self.assertEqual(self.fields(response, 400), ["lines.1.amount"])

    def test_the_other_refusals_name_their_field(self) -> None:
        yesterday = self.tenant.local_date() - datetime.timedelta(days=1)
        cases = {
            "due_date": (422, {"due_date": yesterday.isoformat()}),
            "academic_session": (422, {"academic_session": str(uuid.uuid4())}),
            "lines": (422, {"lines": [self.line("9999999999.99"), self.line("9999999999.99")]}),
            "title": (400, {"title": "   "}),
        }
        for field, (status, overrides) in cases.items():
            with self.subTest(field):
                self.assertEqual(self.fields(self.bill(**overrides), status), [field])

    def test_an_invoice_needs_between_one_and_twenty_lines(self) -> None:
        for lines in ([], [self.line()] * 21):
            with self.subTest(count=len(lines)):
                self.assertEqual(self.bill(lines=lines).status_code, 400)


class AccessTests(OneOffInvoiceTestCase):
    def test_a_student_out_of_reach_reads_as_unknown(self) -> None:
        """Another campus's, another school's and no student at all get one answer."""
        other_tenant = TenantFactory()
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
            elsewhere = StudentFactory(tenant=self.tenant, campus=other_campus)
        with tenant_context(other_tenant.id):
            foreign = StudentFactory(tenant=other_tenant, campus=CampusFactory(tenant=other_tenant))
        cashier = UserFactory(tenant=self.tenant)
        grant(
            cashier,
            "students.student.view",
            "fees.invoice.view",
            "fees.invoice.create",
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )
        authenticate(self.client, cashier)

        answers = [
            self.bill(student=str(student_id)).json()["error"]["details"]
            for student_id in (elsewhere.pk, foreign.pk, uuid.uuid4())
        ]

        self.assertEqual(answers, [[{"field": "student", "issue": "Unknown student."}]] * 3)
        self.assertEqual(self.bill().status_code, 201)

    def test_another_schools_session_and_head_read_as_unknown(self) -> None:
        other_tenant = TenantFactory()
        with tenant_context(other_tenant.id):
            session = AcademicSessionFactory(tenant=other_tenant)
            head = FeeHeadFactory(
                tenant=other_tenant, ledger_account=LedgerAccountFactory(tenant=other_tenant)
            )

        self.assertEqual(
            self.fields(self.bill(academic_session=str(session.pk))), ["academic_session"]
        )
        self.assertEqual(
            self.fields(self.bill(lines=[self.line(fee_head=str(head.pk))])), ["lines.0.fee_head"]
        )

    def test_the_create_key_is_required(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        grant(reader, "students.student.view", "fees.invoice.view")
        authenticate(self.client, reader)
        self.assertEqual(self.bill().status_code, 403)

        grant(self.guardian_user, "fees.invoice.create", is_restricted_principal=True)
        authenticate(self.client, self.guardian_user)
        self.assertEqual(self.bill().status_code, 403)

    def test_the_default_finance_roles_can_bill(self) -> None:
        for role in ("accountant", "finance_staff"):
            with self.subTest(role):
                user = UserFactory(tenant=self.tenant)
                grant_default_role(user, role)
                authenticate(self.client, user)

                self.assertEqual(self.bill(title=f"Trip by {role}").status_code, 201)


class SimultaneousTests(RaceMixin, TransactionTestCase):
    """Two requests at once, each on its own connection (L30)."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, FEATURE)
            user = UserFactory(tenant=self.tenant)
            grant(user, "students.student.view", "fees.invoice.create")
            self.clients = [APIClient(), APIClient()]
            for client in self.clients:
                authenticate(client, user)
            student = StudentFactory(tenant=self.tenant, campus=CampusFactory(tenant=self.tenant))
            head = FeeHeadFactory(
                tenant=self.tenant, ledger_account=LedgerAccountFactory(tenant=self.tenant)
            )
            self.body = {
                "student": str(student.pk),
                "academic_session": str(AcademicSessionFactory(tenant=self.tenant).pk),
                "title": "Museum trip",
                "due_date": self.tenant.local_date().isoformat(),
                "lines": [{"fee_head": str(head.pk), "description": "Entry", "amount": "500.00"}],
            }

    def bill_twice(self, *keys: str) -> list:
        answers: list = []

        def bill(client: APIClient, key: str) -> Callable[[], None]:
            return lambda: answers.append(
                client.post(URL, self.body, format="json", HTTP_IDEMPOTENCY_KEY=key)
            )

        self.race(*(bill(*pair) for pair in zip(self.clients, keys, strict=True)))
        with tenant_atomic(self.tenant.id):
            self.assertEqual(FeeInvoice.objects.count(), 1)
        return answers

    def test_a_double_click_gets_the_first_answer_twice(self) -> None:
        first, second = self.bill_twice("trip-1", "trip-1")

        self.assertEqual((first.status_code, second.status_code), (201, 201), second.content)
        self.assertEqual(second.json()["data"]["id"], first.json()["data"]["id"])

    def test_two_people_using_one_title_are_told_on_the_title(self) -> None:
        first, second = self.bill_twice("trip-1", "trip-2")

        self.assertEqual((first.status_code, second.status_code), (201, 422), second.content)
        self.assertEqual(second.json()["error"]["details"][0]["field"], "title")
