"""What an invoice sends to finance, and when it can still change (ADR-0046)."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.fees_finance.models import Expense, LedgerAccountType, PaymentMethod
from apps.fees_finance.services import decide_expense, reverse_expense
from apps.fees_finance.tests.factories import LedgerAccountFactory
from apps.inventory_assets.purchase_invoices.services import NOTE_NEEDED
from apps.inventory_assets.purchase_invoices.tests.base import FINANCE, PurchaseInvoiceTestCase
from apps.inventory_assets.tests.base import PURCHASE_INVOICES_URL, PURCHASE_ORDERS_URL
from apps.inventory_assets.tests.factories import (
    UserFactory,
    authenticate,
    configure_inventory,
    disable_feature,
    enable_feature,
    expense_category,
    grant_default_role,
    invoice_file,
    supplier,
)
from core.api.exceptions import DomainRuleViolation
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context


class InvoiceExpenseTestCase(PurchaseInvoiceTestCase):
    """Finance is on and ``self.category`` is the school's default category."""

    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, FINANCE)
        self.category = expense_category(self.tenant)
        configure_inventory(self.tenant, default_expense_category_id=str(self.category.pk))

    def reject(self, expense: Expense) -> None:
        with tenant_context(self.tenant.id):
            decide_expense(expense=expense, approve=False, actor_id=uuid.uuid4())

    def reverse(self, expense: Expense) -> None:
        approver = uuid.uuid4()
        with tenant_context(self.tenant.id):
            approved = decide_expense(
                expense=expense,
                approve=True,
                actor_id=approver,
                payment_method=expense.payment_method or PaymentMethod.CASH,
            ).expense
            reverse_expense(expense=approved, reason="Wrong amount", actor_id=approver)


class RecordExpenseTests(InvoiceExpenseTestCase):
    def test_invoice_creates_one_submitted_expense_with_the_billed_amount(self) -> None:
        file = invoice_file(self.user)
        day = self.today - datetime.timedelta(days=3)

        invoice = self.billed(
            "INV-7",
            invoice_date=str(day),
            amount="900.00",
            tax_amount="90.00",
            payment_method="cash",
            file_id=str(file.pk),
        )

        (expense,) = self.expenses()
        self.assertEqual(invoice.expense_id, expense.pk)
        self.assertEqual(
            (expense.status, expense.amount, expense.tax_amount, expense.payment_method),
            ("submitted", Decimal("900.00"), Decimal("90.00"), "cash"),
        )
        self.assertEqual(
            (expense.source_module, expense.source_reference), ("inventory_assets", invoice.pk)
        )
        self.assertEqual(
            (expense.campus_id, expense.vendor_name, expense.expense_date),
            (self.campus.pk, "Paper House", day),
        )
        self.assertEqual(
            (expense.expense_category_id, expense.receipt_file_id, expense.created_by),
            (self.category.pk, file.pk, self.user.pk),
        )
        self.assertIn("INV-7", expense.description)
        self.assertIn(self.order.po_no, expense.description)

    def test_two_invoices_on_one_order_create_two_expenses(self) -> None:
        first = self.billed("INV-1", amount="400.00")
        second = self.billed("INV-2", amount="600.00")

        recorded = {(row.source_reference, row.amount) for row in self.expenses()}
        self.assertEqual(recorded, {(first.pk, Decimal(400)), (second.pk, Decimal(600))})

    def test_category_is_required_only_when_finance_is_on(self) -> None:
        configure_inventory(self.tenant, default_expense_category_id=None)

        self.assert_refused(self.bill(), "expense_category_id")
        self.assertEqual((self.stored_invoices(), self.expenses()), ([], []))

        disable_feature(self.tenant, FINANCE)
        self.assertIsNone(self.billed().expense_category_id)

    def test_the_invoices_category_comes_before_the_orders_and_the_default(self) -> None:
        chosen, of_order = expense_category(self.tenant), expense_category(self.tenant)
        order = self.received_order(expense_category=of_order)
        cases = (
            ("INV-1", {"order": order, "expense_category_id": str(chosen.pk)}, chosen),
            ("INV-2", {"order": order}, of_order),
            ("INV-3", {}, self.category),
        )
        for invoice_no, options, expected in cases:
            with self.subTest(invoice_no):
                invoice = self.billed(invoice_no, **options)
                self.assertEqual(invoice.expense_category_id, expected.pk)
                self.assertEqual(self.expenses()[-1].expense_category_id, expected.pk)

    def test_a_finance_refusal_saves_nothing_and_names_our_fields(self) -> None:
        refusal = DomainRuleViolation(
            {"vendor_name": "a", "receipt_file": "b", "expense_category": "c", "amount": "d"}
        )
        target = "apps.inventory_assets.purchase_invoices.services.record_module_expense"
        with mock.patch(target, side_effect=refusal):
            response = self.bill()

        self.assert_says(
            response, purchase_order_id="a", file_id="b", expense_category_id="c", amount="d"
        )
        self.assertEqual(self.stored_invoices(), [])
        self.billed()

    def test_two_finance_refusals_of_one_of_our_fields_are_both_shown(self) -> None:
        refusal = DomainRuleViolation({"vendor_name": "Too long.", "campus": "Inactive."})
        target = "apps.inventory_assets.purchase_invoices.services.record_module_expense"
        with mock.patch(target, side_effect=refusal):
            response = self.bill()

        self.assertEqual(response.status_code, 422, response.content)
        self.assertCountEqual(
            [(row["field"], row["issue"]) for row in response.json()["error"]["details"]],
            [("purchase_order_id", "Too long."), ("purchase_order_id", "Inactive.")],
        )

    def test_the_list_takes_as_many_queries_for_four_invoices_as_for_one(self) -> None:
        def list_queries(expected_rows: int) -> int:
            with CaptureQueriesContext(connection) as listing:
                response = self.client.get(PURCHASE_INVOICES_URL)
            self.assertEqual(len(response.json()["data"]), expected_rows)
            self.assertEqual(response.json()["data"][0]["expense_status"], "submitted")
            return len(listing)

        self.billed("INV-0")
        list_queries(1)  # Fills the permission and feature caches.
        of_one = list_queries(1)
        for number in range(1, 4):
            order = self.received_order(supplier=supplier(self.tenant))
            self.billed(f"INV-{number}", order=order)

        self.assertEqual(list_queries(4), of_one)


class ExcessExpenseTests(InvoiceExpenseTestCase):
    """Goods worth 1000.00 were received on ``self.order``."""

    def test_finance_reads_the_excess_and_the_note(self) -> None:
        self.billed("INV-1", amount="1000.00", tax_amount="100.00")
        self.billed("INV-2", amount="9000.00", variance_note="Freight and customs")

        within, over = (expense.description for expense in self.expenses())
        self.assertEqual(within, f"Invoice INV-1 for purchase order {self.order.po_no}")
        self.assertEqual(
            over,
            f"Billed 9000.00 above the goods received on {self.order.po_no}: "
            "Freight and customs. Invoice INV-2",
        )

    def test_the_excess_comes_before_the_longest_invoice_number(self) -> None:
        number = "N" * 50
        self.billed(number, amount="1005.00", variance_note="Freight")

        (expense,) = self.expenses()
        self.assertTrue(expense.description.startswith("Billed 5.00 above"), expense.description)
        self.assertIn(number, expense.description)

    def test_an_invoice_without_a_note_still_tells_finance_of_the_excess(self) -> None:
        disable_feature(self.tenant, FINANCE)
        first = self.billed("INV-1", amount="1000.00")
        self.billed("INV-2", amount="5.00", variance_note="Freight")
        enable_feature(self.tenant, FINANCE)

        self.posted(first)

        (expense,) = self.expenses()
        self.assertIn("Billed 5.00 above the goods received", expense.description)

    def test_a_repeat_after_the_excess_changed_keeps_the_live_expense(self) -> None:
        first = self.billed("INV-1", amount="1000.50", variance_note="Rounding")
        self.billed("INV-2", amount="10.00", variance_note="Freight")

        data = self.posted(first)

        self.assertEqual(data["expense_id"], str(first.expense_id))
        self.assertEqual(len(self.expenses()), 2)

    def test_a_corrected_invoice_sends_its_new_excess_and_note(self) -> None:
        invoice = self.billed(amount="1005.00", variance_note="Freight")
        self.reject(self.expenses()[0])

        refused = self.correct(invoice, amount="9000.00")
        self.assert_says(refused, variance_note=NOTE_NEEDED)
        self.corrected(invoice, amount="9000.00", variance_note="Price rise")
        self.posted(invoice)

        self.assertIn(
            f"Billed 8000.00 above the goods received on {self.order.po_no}: Price rise",
            self.expenses()[-1].description,
        )


class PostExpenseTests(InvoiceExpenseTestCase):
    def test_invoice_saved_without_expense_when_finance_is_off_then_posted_later(self) -> None:
        disable_feature(self.tenant, FINANCE)
        invoice = self.billed()
        self.assertIsNone(invoice.expense_id)

        refused = self.post_expense(invoice)
        self.assertEqual(refused.status_code, 422, refused.content)
        self.assertEqual(refused.json()["error"]["code"], "finance_disabled")
        self.assertEqual(self.expenses(), [])

        enable_feature(self.tenant, FINANCE)
        data = self.posted(invoice)

        (expense,) = self.expenses()
        self.assertEqual(
            (data["expense_id"], data["expense_status"], data["expense_category_id"]),
            (str(expense.pk), "submitted", str(self.category.pk)),
        )
        entry = self.audit_entry("post_expense", invoice)
        self.assertEqual(entry.before["expense_id"], None)
        self.assertEqual(entry.after["expense_id"], str(expense.pk))

    def test_posting_again_keeps_the_live_expense(self) -> None:
        invoice = self.billed()

        data = self.posted(invoice)

        self.assertEqual(data["expense_id"], str(invoice.expense_id))
        self.assertEqual(len(self.expenses()), 1)
        with tenant_context(self.tenant.id):
            self.assertFalse(AuditLog.objects.filter(action="post_expense").exists())


class CorrectBilledInvoiceTests(InvoiceExpenseTestCase):
    def test_invoice_cannot_change_while_the_expense_is_live(self) -> None:
        invoice = self.billed()
        changes = {
            "invoice_no": "INV-2",
            "invoice_date": str(self.today - datetime.timedelta(days=1)),
            "amount": "101.00",
            "tax_amount": "1.00",
            "payment_method": "cash",
            "expense_category_id": str(expense_category(self.tenant).pk),
            "file_id": str(invoice_file(self.user).pk),
            "variance_note": "Checked",
        }
        for field, value in changes.items():
            with self.subTest(field):
                self.assert_refused(self.correct(invoice, **{field: value}), field)

        # An unchanged value is no change.
        self.corrected(invoice, amount="100.00", variance_note="")

    def test_invoice_can_be_corrected_after_finance_rejects_or_reverses_it(self) -> None:
        with tenant_context(self.tenant.id):
            LedgerAccountFactory(
                tenant=self.tenant, code="1000", account_type=LedgerAccountType.ASSET
            )
        for ending, expected in ((self.reject, "rejected"), (self.reverse, "reversed")):
            with self.subTest(expected):
                invoice = self.billed(f"INV-{expected}", payment_method="cash")
                before = len(self.expenses())
                ending(self.expenses()[-1])

                corrected = self.corrected(invoice, amount="120.00")
                # Correcting records nothing by itself.
                self.assertEqual(corrected["expense_status"], expected)
                self.assertEqual(len(self.expenses()), before)

                data = self.posted(invoice)
                replacement = self.expenses()[-1]
                self.assertNotEqual(replacement.pk, invoice.expense_id)
                self.assertEqual(data["expense_id"], str(replacement.pk))
                self.assertEqual(
                    (replacement.status, replacement.amount), ("submitted", Decimal("120.00"))
                )

    def test_an_invoice_finance_rejected_still_counts_as_billed(self) -> None:
        self.billed(amount="400.00")
        self.reject(self.expenses()[0])

        response = self.client.get(f"{PURCHASE_ORDERS_URL}/{self.order.pk}/match")

        self.assertEqual(Decimal(response.json()["data"]["billed"]), 400)


class OpenInvoiceFileTests(InvoiceExpenseTestCase):
    def test_keeper_and_finance_can_open_the_file_and_a_teacher_cannot(self) -> None:
        invoice = self.billed(file_id=str(invoice_file(self.user).pk))
        ours = f"{PURCHASE_INVOICES_URL}/{invoice.pk}/file"
        finances = f"/api/v1/expenses/{invoice.expense_id}/receipt"
        for role, opened, refused in (
            ("store_keeper", [ours], [finances]),
            ("accountant", [finances], [ours]),
            ("teacher", [], [ours, finances]),
        ):
            user = UserFactory(tenant=self.tenant)
            grant_default_role(user, role)
            authenticate(self.client, user)
            for url in opened:
                with self.subTest(role, url=url):
                    response = self.client.get(url)
                    self.assertEqual(response.status_code, 200, response.content)
                    self.assertTrue(response.json()["data"]["download_url"])
            for url in refused:
                with self.subTest(role, url=url):
                    self.assertEqual(self.client.get(url).status_code, 403)
