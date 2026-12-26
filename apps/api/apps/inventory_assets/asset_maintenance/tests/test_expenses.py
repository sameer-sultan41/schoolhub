"""What maintenance sends to finance, and when its cost can still change (ADR-0046)."""

from __future__ import annotations

import uuid
from decimal import Decimal
from unittest import mock

from apps.fees_finance.models import Expense, ExpenseStatus, PaymentMethod
from apps.fees_finance.services import decide_expense
from apps.inventory_assets.asset_maintenance.tests.base import (
    CREATE,
    UPDATE,
    VIEW,
    MaintenanceTestCase,
)
from apps.inventory_assets.models import AssetMaintenance
from apps.inventory_assets.tests.factories import (
    asset,
    configure_inventory,
    disable_feature,
    enable_feature,
    expense_category,
    finished_repair,
    maintenance,
    repair_in_progress,
    supplier,
)
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_context

FINANCE = "module.fees_finance"


class ExpenseTestCase(MaintenanceTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, CREATE, UPDATE)
        enable_feature(self.tenant, FINANCE)
        self.category = expense_category(self.tenant)

    def finish(self, **body) -> AssetMaintenance:
        """A repair completed with a cost, through the endpoint."""
        record = repair_in_progress(self.tenant)
        body = {"cost": "1500.00", "expense_category_id": str(self.category.pk)} | body
        self.moved(record, "complete", **body)
        return self.stored_record(record)

    def reject(self, expense: Expense) -> None:
        with tenant_context(self.tenant.id):
            decide_expense(expense=expense, approve=False, actor_id=uuid.uuid4())


class CompleteWithCostTests(ExpenseTestCase):
    def test_complete_sends_finance_the_repair_details(self) -> None:
        workshop = supplier(self.tenant, name="Lens Lab")
        record = repair_in_progress(self.tenant, supplier=workshop, description="New lamp")

        data = self.moved(
            record,
            "complete",
            performed_on=str(self.yesterday),
            cost="1500.00",
            tax_amount="90.00",
            expense_category_id=str(self.category.pk),
            payment_method="cash",
        )

        (expense,) = self.expenses()
        self.assertEqual(
            (expense.source_module, expense.source_reference), ("inventory_assets", record.pk)
        )
        self.assertEqual(
            (expense.amount, expense.tax_amount, expense.payment_method),
            (Decimal("1500.00"), Decimal("90.00"), "cash"),
        )
        self.assertEqual(
            (expense.campus_id, expense.vendor_name, expense.expense_date),
            (record.asset.campus_id, "Lens Lab", self.yesterday),
        )
        self.assertIn(record.asset.asset_tag, expense.description)
        self.assertIn("New lamp", expense.description)
        self.assertEqual((expense.created_by, expense.receipt_file_id), (self.user.pk, None))
        self.assertEqual(
            (data["expense_id"], data["expense_status"]), (str(expense.pk), "submitted")
        )

    def test_complete_with_cost_creates_one_expense_on_retry(self) -> None:
        record = self.finish()

        retry = self.move(
            record, "complete", cost="1500.00", expense_category_id=str(self.category.pk)
        )

        self.assert_refused(retry, "status")
        self.assertEqual([row.pk for row in self.expenses()], [record.expense_id])

    def test_complete_without_cost_creates_no_expense(self) -> None:
        for cost in (None, "0.00"):
            with self.subTest(cost):
                self.assertIsNone(self.finish(cost=cost).expense_id)
        self.assertEqual(self.expenses(), [])

        self.finish(cost="0.01")
        self.assertEqual(len(self.expenses()), 1)

    def test_the_category_falls_back_to_the_record_then_the_settings(self) -> None:
        fallback, own, named = (expense_category(self.tenant) for _ in range(3))
        configure_inventory(self.tenant, default_expense_category_id=str(fallback.pk))
        for on_record, in_request, expected in (
            (None, None, fallback),
            (own, None, own),
            (own, named, named),
        ):
            with self.subTest(expected=expected.name):
                record = repair_in_progress(self.tenant, expense_category=on_record, cost="10.00")
                body = {"expense_category_id": str(in_request.pk)} if in_request else {}
                self.moved(record, "complete", **body)

                stored = self.stored_record(record)
                self.assertEqual(stored.expense_category_id, expected.pk)
                self.assertEqual(self.expenses()[-1].expense_category_id, expected.pk)

    def test_missing_expense_category_is_refused_before_anything_is_saved(self) -> None:
        record = repair_in_progress(self.tenant)

        response = self.move(record, "complete", cost="1500.00")

        self.assert_refused(response, "expense_category_id")
        stored = self.stored_record(record)
        self.assertEqual((stored.status, stored.cost), ("in_progress", None))
        self.assert_asset_status(record.asset, "under_maintenance")
        self.assertEqual(self.expenses(), [])

    def test_a_finance_refusal_names_our_fields(self) -> None:
        inactive = expense_category(self.tenant, is_active=False)
        record = repair_in_progress(self.tenant, expense_category=inactive, cost="10.00")

        self.assert_refused(self.move(record, "complete"), "expense_category_id")
        self.assertEqual(self.stored_record(record).status, "in_progress")

        # Finance's own field names, none of which this API has.
        refusal = DomainRuleViolation(
            {"amount": "a", "vendor_name": "b", "campus": "c", "payment_method": "d"}
        )
        target = "apps.inventory_assets.asset_maintenance.expenses.record_module_expense"
        with mock.patch(target, side_effect=refusal):
            response = self.move(record, "complete")
        self.assert_refused(response, "cost", "supplier_id", "asset_id", "payment_method")

    def test_an_unusable_category_or_payment_method_is_refused(self) -> None:
        inactive = expense_category(self.tenant, is_active=False)
        row = asset(self.tenant)
        gateway = PaymentMethod.ONLINE_GATEWAY.value

        for category_id in (uuid.uuid4(), inactive.pk):
            body = {"expense_category_id": str(category_id)}
            self.assert_refused(self.schedule(row, **body), "expense_category_id")
        self.assert_refused(self.schedule(row, payment_method=gateway), "payment_method")
        self.assertEqual(self.schedule(row, payment_method="cash").status_code, 201)
        for field in ("cost", "tax_amount"):
            response = self.schedule(row, **{field: "-0.01"})
            self.assertEqual(response.status_code, 400, response.content)
            self.assertEqual(self.field_errors(response), {field})


class PostExpenseTests(ExpenseTestCase):
    def test_complete_with_finance_off_succeeds_and_expense_can_be_posted_later(self) -> None:
        disable_feature(self.tenant, FINANCE)
        record = repair_in_progress(self.tenant)
        # No category either: with finance off nothing needs one.
        data = self.moved(record, "complete", cost="1500.00")
        self.assertEqual((data["status"], data["expense_status"]), ("completed", None))

        refused = self.move(record, "post-expense")
        self.assertEqual(refused.status_code, 422, refused.content)
        self.assertEqual(refused.json()["error"]["code"], "finance_disabled")
        self.assertEqual(self.expenses(), [])

        enable_feature(self.tenant, FINANCE)
        edited = self.edit(record, expense_category_id=str(self.category.pk))
        self.assertEqual(edited.status_code, 200, edited.content)
        self.assertEqual(self.moved(record, "post-expense")["expense_status"], "submitted")
        self.assertEqual(len(self.expenses()), 1)

    def test_posting_again_returns_the_same_record(self) -> None:
        record = self.finish()

        data = self.moved(record, "post-expense")

        self.assertEqual(data["expense_id"], str(record.expense_id))
        self.assertEqual(len(self.expenses()), 1)

    def test_only_a_completed_record_with_a_cost_is_posted(self) -> None:
        fields = {"expense_category": self.category}
        for make, cost, refused_on in (
            (maintenance, "10.00", "status"),
            (repair_in_progress, "10.00", "status"),
            (finished_repair, None, "cost"),
            (finished_repair, "0.00", "cost"),
        ):
            with self.subTest(make.__name__, cost=cost):
                record = make(self.tenant, cost=cost, **fields)
                self.assert_refused(self.move(record, "post-expense"), refused_on)
        self.assertEqual(self.expenses(), [])

        self.moved(finished_repair(self.tenant, cost="10.00", **fields), "post-expense")
        self.assertEqual(len(self.expenses()), 1)

    def test_cost_can_be_corrected_after_finance_rejects_it(self) -> None:
        record = self.finish()
        (first,) = self.expenses()
        self.reject(first)

        edited = self.edit(record, cost="1200.00", tax_amount="50.00", payment_method="cheque")
        self.assertEqual(edited.status_code, 200, edited.content)
        self.assertEqual(edited.json()["data"]["expense_status"], "rejected")
        data = self.moved(record, "post-expense")

        _, second = self.expenses()
        self.assertEqual(
            (second.amount, second.tax_amount, second.payment_method),
            (Decimal("1200.00"), Decimal("50.00"), "cheque"),
        )
        self.assertEqual(
            (data["expense_id"], data["expense_status"]), (str(second.pk), "submitted")
        )
        entry = self.audit_entry("post_expense", record)
        self.assertEqual(
            (entry.before["expense_id"], entry.after["expense_id"]),
            (str(first.pk), str(second.pk)),
        )

    def test_live_expense_blocks_an_edit_of_what_finance_was_sent(self) -> None:
        record = self.finish(payment_method="cash")
        other = expense_category(self.tenant)
        changes = {
            "cost": "1.00",
            "tax_amount": "1.00",
            "expense_category_id": str(other.pk),
            "payment_method": None,
            "supplier_id": str(supplier(self.tenant).pk),
            "performed_on": str(self.yesterday),
        }
        for field, value in changes.items():
            with self.subTest(field):
                self.assert_refused(self.edit(record, **{field: value}), field)

        same = self.edit(record, cost="1500.00", payment_method="cash", description="Done")
        self.assertEqual(same.status_code, 200, same.content)
        self.reject(self.expenses()[0])
        for field, value in changes.items():
            with self.subTest(field, rejected=True):
                self.assertEqual(self.edit(record, **{field: value}).status_code, 200)

    def test_repair_shows_the_expense_status(self) -> None:
        record = self.finish()
        self.assertEqual(self.read(record)["expense_status"], ExpenseStatus.SUBMITTED)

        self.reject(self.expenses()[0])

        self.assertEqual(self.read(record)["expense_status"], ExpenseStatus.REJECTED)
        self.assertIsNone(self.read(maintenance(self.tenant))["expense_status"])
