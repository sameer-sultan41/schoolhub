"""Recording and correcting supplier invoices while the school does not use finance."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal
from unittest import mock

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.fees_finance.models import PaymentMethod
from apps.inventory_assets.models import PurchaseOrderStatus as Status
from apps.inventory_assets.models import Supplier, SupplierStatus
from apps.inventory_assets.purchase_invoices.services import (
    NOTE_NEEDED,
    NOTHING_RECEIVED,
    NUMBER_TAKEN,
    ORDER_FIXED,
    UNKNOWN_ORDER,
)
from apps.inventory_assets.purchase_invoices.tests.base import FINANCE, PurchaseInvoiceTestCase
from apps.inventory_assets.purchase_orders.tests.base import (
    UNKNOWN_EXPENSE_CATEGORY,
    UPDATE,
    VIEW,
)
from apps.inventory_assets.tests.base import PURCHASE_INVOICES_URL, PURCHASE_ORDERS_URL
from apps.inventory_assets.tests.factories import (
    UserFactory,
    authenticate,
    campus,
    disable_feature,
    expense_category,
    grant,
    invoice_file,
    purchase_invoice,
    purchase_order,
    stock_item,
    supplier,
)
from core.audit.models import AuditLog
from core.files.models import FileStatus
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class WithoutFinanceTestCase(PurchaseInvoiceTestCase):
    def setUp(self) -> None:
        super().setUp()
        disable_feature(self.tenant, FINANCE)


class RecordInvoiceTests(WithoutFinanceTestCase):
    def test_the_answer_is_the_invoice_with_the_orders_supplier(self) -> None:
        category = expense_category(self.tenant)
        file = invoice_file(self.user)

        response = self.bill(
            "  INV-7 ",
            amount="400.00",
            tax_amount="40.00",
            payment_method="cheque",
            expense_category_id=str(category.pk),
            file_id=str(file.pk),
            variance_note="As agreed",
        )

        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()["data"]
        expected = {
            "purchase_order_id": str(self.order.pk),
            "po_no": self.order.po_no,
            "supplier_id": str(self.supplier.pk),
            "supplier_name": "Paper House",
            "invoice_no": "INV-7",
            "invoice_date": str(self.today),
            "amount": "400.00",
            "tax_amount": "40.00",
            "payment_method": "cheque",
            "expense_category_id": str(category.pk),
            "file_id": str(file.pk),
            "variance_note": "As agreed",
            "expense_id": None,
            "expense_status": None,
            "created_by": str(self.user.pk),
        }
        self.assertEqual({field: data[field] for field in expected}, expected)
        (stored,) = self.stored_invoices()
        self.assertEqual(self.audit_entry("create", stored).after["invoice_no"], "INV-7")

    def test_invoice_refused_before_the_first_receipt(self) -> None:
        for status in (
            Status.DRAFT,
            Status.PENDING_APPROVAL,
            Status.APPROVED,
            Status.ORDERED,
            Status.CANCELED,
        ):
            with self.subTest(status):
                order = self.received_order(0, status=status)
                self.assert_says(self.bill(order=order), purchase_order_id=NOTHING_RECEIVED)
        self.assertEqual(self.stored_invoices(), [])

        for status in (Status.PARTIALLY_RECEIVED, Status.RECEIVED, Status.CLOSED_SHORT):
            with self.subTest(status):
                self.billed(f"INV-{status}", order=self.received_order(5, status=status))

    def test_an_inactive_supplier_can_still_bill(self) -> None:
        with tenant_context(self.tenant.id):
            Supplier.objects.filter(pk=self.supplier.pk).update(status=SupplierStatus.INACTIVE)

        self.assertEqual(self.billed().supplier_id, self.supplier.pk)

    def test_same_supplier_invoice_number_is_refused(self) -> None:
        self.billed("INV-7")
        second = self.billed("INV-8", order=self.received_order())

        repeated = self.bill("inv-7", order=self.received_order())
        self.assert_says(repeated, invoice_no=NUMBER_TAKEN)
        self.assert_says(self.correct(second, invoice_no="inv-7"), invoice_no=NUMBER_TAKEN)

        others = self.received_order(supplier=supplier(self.tenant))
        self.billed("INV-7", order=others)

    def test_the_number_of_a_deleted_invoice_is_free(self) -> None:
        purchase_invoice(
            self.tenant,
            purchase_order=self.order,
            invoice_no="INV-7",
            deleted_at=timezone.now(),
        )

        self.billed("INV-7")

    def test_the_date_is_not_after_the_schools_today(self) -> None:
        tomorrow = self.today + datetime.timedelta(days=1)

        self.assert_refused(self.bill(invoice_date=str(tomorrow)), "invoice_date")
        self.billed(invoice_date=str(self.today))

    def test_amounts_and_number_are_checked(self) -> None:
        cases = {
            "amount": ("0.00", "-1.00"),
            "tax_amount": ("-0.01",),
            "invoice_no": ("  ", "x" * 51),
        }
        for field, values in cases.items():
            for value in values:
                with self.subTest(field, value=value):
                    response = self.bill(**{"invoice_no": "INV-1", field: value})
                    self.assertEqual(response.status_code, 400, response.content)
                    self.assertEqual(self.field_errors(response), {field})
        self.billed("x" * 50, amount="0.01", tax_amount="0.00")

    def test_the_database_refuses_amounts_out_of_range(self) -> None:
        for constraint, fields in (
            ("purchase_invoices_amount", {"amount": 0}),
            ("purchase_invoices_tax_amount", {"tax_amount": -1}),
        ):
            with (
                self.subTest(constraint),
                self.assertRaisesRegex(IntegrityError, constraint),
                transaction.atomic(),
            ):
                purchase_invoice(self.tenant, purchase_order=self.order, **fields)
        purchase_invoice(self.tenant, purchase_order=self.order, amount=1, tax_amount=0)

    def test_an_unusable_category_or_payment_method_is_refused(self) -> None:
        inactive = expense_category(self.tenant, is_active=False)
        for category_id in (uuid.uuid4(), inactive.pk):
            response = self.bill(expense_category_id=str(category_id))
            self.assert_says(response, expense_category_id=UNKNOWN_EXPENSE_CATEGORY)
        gateway = self.bill(payment_method=PaymentMethod.ONLINE_GATEWAY.value)
        self.assert_refused(gateway, "payment_method")

        usable = expense_category(self.tenant)
        self.billed(expense_category_id=str(usable.pk), payment_method="cash")


class VarianceTests(WithoutFinanceTestCase):
    def test_billing_more_than_received_value_needs_a_note(self) -> None:
        # 6 of 10 came, worth 600.00 of the 1000.00 ordered.
        order = self.received_order(6, status=Status.PARTIALLY_RECEIVED)
        self.billed("INV-1", order=order, amount="400.00", tax_amount="80.00")
        self.billed("INV-2", order=order, amount="200.00")

        self.assert_says(self.bill("INV-3", order=order, amount="0.01"), variance_note=NOTE_NEEDED)
        self.assertEqual(len(self.stored_invoices()), 2)

        self.billed("INV-3", order=order, amount="0.01", variance_note="Delivery fee")

    def test_a_correction_that_exceeds_the_received_value_needs_a_note(self) -> None:
        self.billed("INV-1", amount="700.00")
        second = self.billed("INV-2", amount="300.00")

        self.assert_says(self.correct(second, amount="300.01"), variance_note=NOTE_NEEDED)

        data = self.corrected(second, amount="300.01", variance_note="Rounded up")
        self.assertEqual(data["amount"], "300.01")
        self.assert_says(self.correct(second, variance_note=""), variance_note=NOTE_NEEDED)

    def test_raising_an_invoice_that_is_over_needs_the_note_again(self) -> None:
        invoice = self.billed(amount="1005.00", variance_note="Delivery fee")

        self.assert_says(self.correct(invoice, amount="1006.00"), variance_note=NOTE_NEEDED)
        refused = self.correct(invoice, amount="1006.00", variance_note="")
        self.assert_says(refused, variance_note=NOTE_NEEDED)
        self.assertEqual(self.stored_invoices()[0].amount, Decimal("1005.00"))

        # The same reason may still be the right one.
        data = self.corrected(invoice, amount="1006.00", variance_note="Delivery fee")
        self.assertEqual((data["amount"], data["variance_note"]), ("1006.00", "Delivery fee"))

    def test_a_note_covers_a_lower_amount_and_other_corrections(self) -> None:
        invoice = self.billed(amount="1005.00", variance_note="Delivery fee")

        self.corrected(invoice, amount="1004.00")
        self.corrected(invoice, invoice_no="INV-9", tax_amount="1.00")
        self.corrected(invoice, amount="900.00")
        # Raised, but not above what was received.
        self.corrected(invoice, amount="1000.00")

    def test_a_deleted_invoice_is_not_counted(self) -> None:
        purchase_invoice(
            self.tenant,
            purchase_order=self.order,
            amount=Decimal("1000.00"),
            deleted_at=timezone.now(),
        )

        self.billed(amount="1000.00")


class CorrectInvoiceTests(WithoutFinanceTestCase):
    def test_a_correction_is_audited_with_only_what_changed(self) -> None:
        invoice = self.billed()

        self.corrected(invoice, amount="150.00", invoice_no=invoice.invoice_no)

        entry = self.audit_entry("update", invoice)
        self.assertEqual((entry.before, entry.after), ({"amount": "100.00"}, {"amount": "150.00"}))

    def test_a_correction_that_changes_nothing_writes_no_audit_entry(self) -> None:
        invoice = self.billed()

        self.corrected(invoice, amount="100.00", purchase_order_id=str(self.order.pk))

        with tenant_context(self.tenant.id):
            self.assertFalse(AuditLog.objects.filter(action="update").exists())
        self.corrected(invoice, amount="150.00")
        self.audit_entry("update", invoice)

    def test_the_order_of_an_invoice_is_fixed(self) -> None:
        invoice = self.billed()

        response = self.correct(invoice, purchase_order_id=str(self.received_order().pk))

        self.assert_says(response, purchase_order_id=ORDER_FIXED)
        self.assertEqual(self.stored_invoices()[0].purchase_order_id, self.order.pk)


class InvoiceFileTests(WithoutFinanceTestCase):
    def test_invoice_file_must_belong_to_the_tenant_and_purpose(self) -> None:
        # The other school's file carries this user's id, so only its school is wrong.
        elsewhere = UserFactory()
        unusable = {
            "another school's": invoice_file(elsewhere, created_by=self.user.pk).pk,
            "another purpose": invoice_file(self.user, purpose="inventory.asset-photo").pk,
            "not confirmed": invoice_file(self.user, status=FileStatus.PENDING).pk,
            "deleted": invoice_file(self.user, deleted_at=timezone.now()).pk,
            "unknown": uuid.uuid4(),
        }
        invoice = self.billed("INV-1")
        for name, file_id in unusable.items():
            with self.subTest(name):
                self.assert_refused(self.bill("INV-2", file_id=str(file_id)), "file_id")
                self.assert_refused(self.correct(invoice, file_id=str(file_id)), "file_id")

        self.billed("INV-2", file_id=str(invoice_file(self.user).pk))

    def test_a_file_someone_else_uploaded_is_refused(self) -> None:
        colleague = UserFactory(tenant=self.tenant)

        self.assert_refused(self.bill(file_id=str(invoice_file(colleague).pk)), "file_id")
        self.billed(file_id=str(invoice_file(self.user).pk))

    def test_an_invoice_without_a_usable_file_is_404(self) -> None:
        deleted = invoice_file(self.user, deleted_at=timezone.now())
        for name, file in (("none", None), ("deleted", deleted)):
            with self.subTest(name):
                invoice = purchase_invoice(self.tenant, purchase_order=self.order, file=file)
                self.assertEqual(self.open_file(invoice).status_code, 404)

        kept = purchase_invoice(
            self.tenant, purchase_order=self.order, file=invoice_file(self.user)
        )
        self.assertEqual(self.open_file(kept).status_code, 200)


class InvoiceAccessTests(WithoutFinanceTestCase):
    def sign_in(self, *keys: str, **scope):
        user = UserFactory(tenant=self.tenant)
        grant(user, *keys, **scope)
        authenticate(self.client, user)
        return user

    def test_the_view_key_reads_and_the_update_key_writes(self) -> None:
        invoice = purchase_invoice(
            self.tenant, purchase_order=self.order, file=invoice_file(self.user)
        )
        url = f"{PURCHASE_INVOICES_URL}/{invoice.pk}"
        reader = self.sign_in(VIEW)

        for path in (PURCHASE_INVOICES_URL, url, f"{url}/file"):
            with self.subTest(path):
                self.assertEqual(self.client.get(path).status_code, 200)
        self.assertEqual(self.bill().status_code, 403)
        self.assertEqual(self.correct(invoice, amount="20.00").status_code, 403)
        self.assertEqual(self.post_expense(invoice).status_code, 403)

        self.allow(UPDATE, user=reader)
        self.billed()
        self.corrected(invoice, amount="20.00")
        # 422, for finance is off: the key was accepted.
        self.assertEqual(self.post_expense(invoice).status_code, 422)

        self.sign_in("inventory.supplier.view")
        for path in (PURCHASE_INVOICES_URL, url, f"{url}/file"):
            with self.subTest(path):
                self.assertEqual(self.client.get(path).status_code, 403)

    def test_a_campus_keeper_cannot_reach_another_campus_invoices_or_order(self) -> None:
        away = campus(self.tenant)
        line = {"stock_item": stock_item(self.tenant, campus=away), "received_quantity": 10}
        their_order = purchase_order(self.tenant, lines=[line], status=Status.RECEIVED)
        keeper = self.sign_in(VIEW, UPDATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        mine, theirs = (
            purchase_invoice(self.tenant, purchase_order=order, file=invoice_file(keeper))
            for order in (self.order, their_order)
        )

        listed = self.client.get(PURCHASE_INVOICES_URL).json()["data"]
        self.assertEqual([row["id"] for row in listed], [str(mine.pk)])
        sends = {
            "open": lambda row: self.client.get(f"{PURCHASE_INVOICES_URL}/{row.pk}"),
            "file": self.open_file,
            "correct": lambda row: self.correct(row, amount="20.00"),
            "match": lambda row: self.client.get(
                f"{PURCHASE_ORDERS_URL}/{row.purchase_order_id}/match"
            ),
        }
        for name, send in sends.items():
            with self.subTest(name):
                self.assertEqual(send(theirs).status_code, 404)
                self.assertEqual(send(mine).status_code, 200)
        self.assertEqual(self.post_expense(theirs).status_code, 404)
        self.assertEqual(self.post_expense(mine).status_code, 422)
        with mock.patch("core.documents.render_pdf", return_value=b"%PDF-stub"):
            for order, expected in ((their_order, 404), (self.order, 200)):
                printed = self.client.get(f"{PURCHASE_ORDERS_URL}/{order.pk}/pdf")
                self.assertEqual(printed.status_code, expected)

    def test_an_order_out_of_reach_answers_like_an_unknown_one(self) -> None:
        line = {"stock_item": stock_item(self.tenant), "received_quantity": 10}
        elsewhere = purchase_order(self.tenant, lines=[line], status=Status.RECEIVED)
        # Reads the whole school and writes on one campus: the write key's scope decides.
        keeper = self.sign_in(VIEW)
        grant(keeper, UPDATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        for order_id in (elsewhere.pk, uuid.uuid4()):
            response = self.bill(purchase_order_id=str(order_id))
            self.assert_says(response, purchase_order_id=UNKNOWN_ORDER)
        self.billed()


class ListInvoiceTests(WithoutFinanceTestCase):
    def test_the_list_is_filtered_and_searched(self) -> None:
        first = self.billed("INV-1")
        other_order = self.received_order(supplier=supplier(self.tenant, name="Lens Lab"))
        second = self.billed("INV-2", order=other_order)

        for params, expected in (
            ({}, {first, second}),
            ({"purchase_order_id": other_order.pk}, {second}),
            ({"supplier_id": self.supplier.pk}, {first}),
            ({"search": "INV-2"}, {second}),
            ({"search": "Paper House"}, {first}),
        ):
            with self.subTest(params):
                response = self.client.get(PURCHASE_INVOICES_URL, params)
                self.assertEqual(response.status_code, 200, response.content)
                listed = {row["id"] for row in response.json()["data"]}
                self.assertEqual(listed, {str(invoice.pk) for invoice in expected})
