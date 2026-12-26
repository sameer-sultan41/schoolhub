"""`student_dues`, which the certificates module reads before a transfer certificate."""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.utils import timezone

from apps.fees_finance.models import InvoiceStatus
from apps.fees_finance.services import student_dues
from apps.fees_finance.tests.base import FeesFinanceAPITestCase
from apps.fees_finance.tests.factories import FeeInvoiceFactory
from core.tenancy.context import tenant_context


class StudentDuesTests(FeesFinanceAPITestCase):
    def invoice(self, amount: str, **values) -> None:
        with tenant_context(self.tenant.id):
            FeeInvoiceFactory(
                tenant=self.tenant,
                **{
                    "student": self.student,
                    "academic_session": self.session,
                    "subtotal": Decimal(amount),
                    # Unique per student and period, so each invoice names its own.
                    "period_label": f"Period {amount}",
                    **values,
                },
            )

    def dues(self) -> Decimal:
        with tenant_context(self.tenant.id):
            return student_dues(student_id=self.student.pk)

    def test_every_issued_balance_of_the_student_is_added_up(self) -> None:
        self.invoice("100.00", status=InvoiceStatus.OVERDUE)
        self.invoice("250.00", due_date=datetime.date(2099, 1, 1))
        self.invoice("40.00", status=InvoiceStatus.PARTIALLY_PAID, paid_total=Decimal("15.00"))

        self.assertEqual(self.dues(), Decimal("375.00"))

    def test_what_is_not_owed_is_left_out(self) -> None:
        self.invoice("1.00", status=InvoiceStatus.DRAFT)
        self.invoice("2.00", status=InvoiceStatus.CANCELED, canceled_reason="Raised twice.")
        self.invoice("4.00", status=InvoiceStatus.PAID, paid_total=Decimal("4.00"))
        self.invoice("8.00", deleted_at=timezone.now())
        self.invoice("16.00", student=self.students[1])

        self.assertEqual(self.dues(), Decimal("0.00"))
