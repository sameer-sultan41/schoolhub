"""A student with unpaid invoices cannot leave without a waiver, nor be deleted."""

from __future__ import annotations

from decimal import Decimal

from apps.fees_finance.models import FeeInvoice, InvoiceStatus
from apps.fees_finance.services import FEATURE
from apps.fees_finance.tests.base import FeesFinanceAPITestCase
from apps.fees_finance.tests.factories import (
    FeeInvoiceFactory,
    disable_feature,
    enable_feature,
    grant,
)
from apps.student_management.models import Student, StudentStatus
from core.tenancy.context import tenant_context


class StudentClearanceTests(FeesFinanceAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.students")
        grant(
            self.user,
            "students.student.view",
            "students.student.withdraw",
            "students.student.delete",
            "students.withdrawal.approve",
        )

    def invoice(self, amount: str, **values) -> FeeInvoice:
        with tenant_context(self.tenant.id):
            return FeeInvoiceFactory(
                tenant=self.tenant,
                **{
                    "student": self.student,
                    "academic_session": self.session,
                    "subtotal": Decimal(amount),
                    "period_label": f"Period {amount}",
                    **values,
                },
            )

    def withdraw(self, *, waive: bool = False):
        return self.client.post(
            f"/api/v1/students/{self.student.pk}:withdraw",
            {
                "reason": "Family relocation",
                "effective_date": "2026-09-30",
                "waive_clearance": waive,
            },
            format="json",
        )

    def student_status(self) -> str:
        with tenant_context(self.tenant.id):
            return Student.objects.get(pk=self.student.pk).status

    def test_unpaid_invoices_block_a_withdrawal_until_it_is_waived(self) -> None:
        self.invoice("100.00", status=InvoiceStatus.OVERDUE)
        self.invoice("40.00", status=InvoiceStatus.PARTIALLY_PAID, paid_total=Decimal("15.00"))

        refused = self.withdraw()

        self.assertEqual(refused.status_code, 422, refused.content)
        self.assertIn(
            "Cannot withdraw: 2 fee invoices not fully paid, 125.00 still owed.",
            refused.content.decode(),
        )
        self.assertEqual(refused.json()["error"]["meta"], {"reason": "clearance_blocked"})
        self.assertEqual(self.student_status(), StudentStatus.ACTIVE)

        self.assertEqual(self.withdraw(waive=True).status_code, 200)
        self.assertEqual(self.student_status(), StudentStatus.WITHDRAWN)

    def test_a_student_who_owes_nothing_withdraws(self) -> None:
        self.invoice("1.00", status=InvoiceStatus.DRAFT)
        self.invoice("2.00", status=InvoiceStatus.CANCELED, canceled_reason="Raised twice.")
        self.invoice("4.00", status=InvoiceStatus.PAID, paid_total=Decimal("4.00"))
        self.invoice("8.00", student=self.students[1])

        response = self.withdraw()

        self.assertEqual(response.status_code, 200, response.content)

    def test_an_unpaid_invoice_refuses_a_delete(self) -> None:
        self.invoice("100.00")

        response = self.client.delete(f"/api/v1/students/{self.student.pk}")

        self.assertEqual(response.status_code, 409, response.content)
        self.assertIn("1 fee invoice not fully paid, 100.00 still owed", response.content.decode())

    def test_no_check_while_the_fees_module_is_off(self) -> None:
        self.invoice("100.00")
        disable_feature(self.tenant, FEATURE)

        self.assertEqual(self.withdraw().status_code, 200)
