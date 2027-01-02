"""`refunds.processed_by`: who paid a refund out, and the backfill of older rows."""

from __future__ import annotations

import datetime
import importlib
import uuid
from decimal import Decimal

from django.apps import apps as django_apps
from django.db import connection

from apps.fees_finance.models import Payment, PaymentMethod, PaymentStatus, Refund, RefundStatus
from apps.fees_finance.tests.base import NOW
from apps.fees_finance.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    FeeInvoiceFactory,
    PaymentFactory,
    StudentFactory,
    TenantFactory,
    UserFactory,
)
from apps.fees_finance.tests.test_reports import ReportTestCase
from core.tenancy.context import TENANT_GUC, tenant_context


class ProcessedByTests(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.payment = self._pay(self._invoice(due=datetime.date(2026, 9, 10)), Decimal("1000.00"))
        self.cashier = UserFactory(tenant=self.tenant)

    def test_paying_a_refund_out_records_who_did_it(self) -> None:
        refund = self._refund(self.payment, "250.00", by=self.cashier)

        with tenant_context(self.tenant.id):
            refund.refresh_from_db()
        self.assertEqual(refund.processed_by, self.cashier.pk)


class ProcessedByBackfillTests(ReportTestCase):
    """`0017_refund_processed_by`'s data step, called with today's models and no schema editor."""

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        cls.migration = importlib.import_module(
            "apps.fees_finance.migrations.0017_refund_processed_by"
        )

    def setUp(self) -> None:
        super().setUp()
        self.payment = self._pay(self._invoice(due=datetime.date(2026, 9, 10)), Decimal("1000.00"))
        self.writer = UserFactory(tenant=self.tenant)

    def backfill(self) -> None:
        self.migration.backfill_processed_by(django_apps, None)

    def refund_row(
        self, payment: Payment, status: str, *, processed_by: uuid.UUID | None = None
    ) -> Refund:
        """A refund last written by ``self.writer``. Call it with the payment's school bound."""
        return Refund.objects.create(
            tenant_id=payment.tenant_id,
            payment=payment,
            student_id=payment.student_id,
            amount=Decimal("10.00"),
            reason="Overpaid",
            status=status,
            requested_by=self.user.pk,
            approved_by=self.writer.pk,
            method=PaymentMethod.CASH,
            processed_at=NOW if status == RefundStatus.PROCESSED else None,
            processed_by=processed_by,
            updated_by=self.writer.pk,
        )

    def test_a_processed_refund_takes_its_last_writer(self) -> None:
        with tenant_context(self.tenant.id):
            refund = self.refund_row(self.payment, RefundStatus.PROCESSED)
            self.backfill()
            refund.refresh_from_db()

        self.assertEqual(refund.processed_by, self.writer.pk)

    def test_a_refund_not_paid_out_or_already_stamped_is_left_alone(self) -> None:
        with tenant_context(self.tenant.id):
            approved = self.refund_row(self.payment, RefundStatus.APPROVED)
            stamped = self.refund_row(
                self.payment, RefundStatus.PROCESSED, processed_by=self.user.pk
            )
            self.backfill()
            approved.refresh_from_db()
            stamped.refresh_from_db()

        self.assertIsNone(approved.processed_by)
        self.assertEqual(stamped.processed_by, self.user.pk)

    def test_every_school_is_backfilled_and_the_binding_is_restored(self) -> None:
        other = TenantFactory()
        with tenant_context(other.id):
            student = StudentFactory(tenant=other, campus=CampusFactory(tenant=other))
            invoice = FeeInvoiceFactory(
                tenant=other,
                student=student,
                academic_session=AcademicSessionFactory(tenant=other),
            )
            payment = PaymentFactory(
                tenant=other,
                fee_invoice=invoice,
                student=student,
                status=PaymentStatus.CONFIRMED,
                paid_at=NOW,
            )
            foreign = self.refund_row(payment, RefundStatus.PROCESSED)

        with tenant_context(self.tenant.id):
            self.backfill()
            with connection.cursor() as cursor:
                cursor.execute("SELECT current_setting(%s, true)", [TENANT_GUC])
                bound = cursor.fetchone()[0]

        self.assertEqual(bound, str(self.tenant.id))
        with tenant_context(other.id):
            foreign.refresh_from_db()
        self.assertEqual(foreign.processed_by, self.writer.pk)
