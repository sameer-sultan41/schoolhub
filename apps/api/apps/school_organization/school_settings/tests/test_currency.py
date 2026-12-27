"""The currency is fixed once the school has recorded amounts (ADR-0062)."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal

from django.apps import apps
from django.db import connection
from django.db.models import DecimalField
from django.test import SimpleTestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework import status

from apps.fees_finance.models import LedgerEntry, LedgerReferenceType
from apps.fees_finance.tests.factories import (
    ExpenseCategoryFactory,
    ExpenseFactory,
    FeeInvoiceFactory,
    FeeStructureFactory,
    FineFactory,
    LedgerAccountFactory,
    StudentChargeFactory,
    fine_head,
)
from apps.inventory_assets.models import StockItem
from apps.inventory_assets.tests import factories as inventory
from apps.library.tests.factories import make_copy, make_fine, make_loan, make_member, make_title
from apps.school_organization.school_settings.currency import RECORDED_MONEY
from apps.school_organization.tests.base import SchoolOrganizationAPITestCase
from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    TenantFactory,
)
from apps.student_management.tests.factories import StudentFactory
from apps.transport.tests.factories import (
    RouteFactory,
    RouteStopFactory,
    VehicleFactory,
    VehicleMaintenanceFactory,
)
from core.money.currencies import ISO_4217_CODES
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantScopedModel

SETTINGS = "/api/v1/school-settings"

COVERED = "written only under a row of the recorded model beside it"
PRICE = "a price or rate set up in advance; nothing is recorded from it yet"
QUANTITY = "a quantity, not money"

# Every tenant table with a `numeric(12,2)` column that does not fix the currency, and why.
NOT_RECORDED = {
    "fees_finance.FeeInvoiceLine": f"{COVERED}: FeeInvoice",
    "fees_finance.FeeVoucher": f"{COVERED}: FeeInvoice",
    "fees_finance.Receipt": f"{COVERED}: Payment",
    "fees_finance.Refund": f"{COVERED}: Payment",
    "inventory_assets.PurchaseOrderItem": f"{COVERED}: PurchaseOrder",
    "admissions.AdmissionCampaign": PRICE,
    "fees_finance.Budget": PRICE,
    "fees_finance.Discount": PRICE,
    "fees_finance.FeeSchedule": PRICE,
    "fees_finance.Scholarship": PRICE,
    "transport.Route": PRICE,
    "transport.RouteStop": PRICE,
    "inventory_assets.PurchaseReceiptItem": QUANTITY,
    "inventory_assets.StockAdjustment": QUANTITY,
    "inventory_assets.StockAuditItem": QUANTITY,
    "inventory_assets.StockRequestItem": QUANTITY,
}


class MoneyColumnsAreClassifiedTests(SimpleTestCase):
    def test_every_money_table_is_recorded_or_says_why_not(self) -> None:
        with_amounts = {
            model._meta.label
            for model in apps.get_models()
            if issubclass(model, TenantScopedModel)
            and any(
                isinstance(field, DecimalField)
                and (field.max_digits, field.decimal_places) == (12, 2)
                for field in model._meta.get_fields()
            )
        }
        recorded = {model._meta.label for model, _ in RECORDED_MONEY}

        self.assertEqual(
            with_amounts,
            recorded | set(NOT_RECORDED),
            "Add a new table with amounts to RECORDED_MONEY (school_settings/currency.py), or to "
            "NOT_RECORDED here with the reason it does not fix the school's currency.",
        )
        self.assertEqual(recorded & set(NOT_RECORDED), set())


class CurrencyChangeTests(SchoolOrganizationAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow("school.settings.view", "school.settings.update")

    def change(self, currency: str = "PKR"):
        return self.client.patch(SETTINGS, {"currency": currency}, format="json")

    def assert_refused(self) -> None:
        response = self.change()
        self.assertEqual(
            response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY, response.json()
        )
        self.assertEqual(response.json()["error"]["details"][0]["field"], "currency")
        self.tenant.refresh_from_db()
        self.assertEqual(self.tenant.currency, "USD")

    def assert_allowed(self) -> None:
        response = self.change()
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.tenant.refresh_from_db()
        self.assertEqual(self.tenant.currency, "PKR")

    def student(self, tenant=None):
        tenant = tenant or self.tenant
        return StudentFactory(tenant=tenant, campus=CampusFactory(tenant=tenant))

    def invoice(self, tenant=None) -> None:
        tenant = tenant or self.tenant
        with tenant_context(tenant.id):
            FeeInvoiceFactory(
                tenant=tenant,
                student=self.student(tenant),
                academic_session=AcademicSessionFactory(tenant=tenant),
            )

    def test_a_ledger_entry_fixes_it(self) -> None:
        with tenant_context(self.tenant.id):
            LedgerEntry.objects.create(
                tenant=self.tenant,
                transaction_id=uuid.uuid4(),
                entry_date=datetime.date(2026, 9, 1),
                ledger_account=LedgerAccountFactory(tenant=self.tenant),
                debit=Decimal("10.00"),
                reference_type=LedgerReferenceType.values[0],
            )
        self.assert_refused()

    def test_an_invoice_fixes_it(self) -> None:
        self.invoice()
        self.assert_refused()

    def test_a_pending_fine_fixes_it(self) -> None:
        with tenant_context(self.tenant.id):
            FineFactory(
                tenant=self.tenant,
                student=self.student(),
                fee_head=fine_head(self.tenant, LedgerAccountFactory(tenant=self.tenant)),
            )
        self.assert_refused()

    def test_a_pending_student_charge_fixes_it(self) -> None:
        with tenant_context(self.tenant.id):
            StudentChargeFactory(
                tenant=self.tenant,
                student=self.student(),
                academic_session=AcademicSessionFactory(tenant=self.tenant),
                fee_head=fine_head(self.tenant, LedgerAccountFactory(tenant=self.tenant)),
            )
        self.assert_refused()

    def test_an_expense_fixes_it_until_it_is_deleted(self) -> None:
        with tenant_context(self.tenant.id):
            expense = ExpenseFactory(
                tenant=self.tenant,
                expense_category=ExpenseCategoryFactory(
                    tenant=self.tenant, ledger_account=LedgerAccountFactory(tenant=self.tenant)
                ),
            )
        self.assert_refused()

        with tenant_context(self.tenant.id):
            expense.deleted_at = timezone.now()
            expense.save()
        self.assert_allowed()

    def test_a_purchase_order_fixes_it(self) -> None:
        inventory.purchase_order(self.tenant)
        self.assert_refused()

    def test_an_asset_fixes_it_only_with_a_cost(self) -> None:
        asset = inventory.asset(self.tenant)
        self.assert_allowed()

        with tenant_context(self.tenant.id):
            asset.purchase_cost = Decimal("900.00")
            asset.save()
        response = self.change("USD")
        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_a_book_copy_with_a_price_fixes_it(self) -> None:
        make_copy(make_title(self.tenant), purchase_price=Decimal("12.00"))
        self.assert_refused()

    def test_a_library_fine_fixes_it(self) -> None:
        make_fine(make_loan(make_member(self.tenant), make_copy(make_title(self.tenant))))
        self.assert_refused()

    def test_a_repair_fixes_it_only_with_a_cost(self) -> None:
        record = inventory.maintenance(self.tenant)
        self.assert_allowed()

        with tenant_context(self.tenant.id):
            record.cost = Decimal("40.00")
            record.save()
        response = self.change("USD")
        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_vehicle_work_fixes_it_only_with_a_cost(self) -> None:
        with tenant_context(self.tenant.id):
            work = VehicleMaintenanceFactory(
                tenant=self.tenant, vehicle=VehicleFactory(tenant=self.tenant)
            )
        self.assert_allowed()

        with tenant_context(self.tenant.id):
            work.cost = Decimal("40.00")
            work.save()
        response = self.change("USD")
        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_route_fares_do_not_fix_it(self) -> None:
        with tenant_context(self.tenant.id):
            route = RouteFactory(tenant=self.tenant, default_fee_amount=Decimal("3000.00"))
            RouteStopFactory(tenant=self.tenant, route=route, fee_amount=Decimal("2500.00"))
        self.assert_allowed()

    def test_priced_stock_fixes_it(self) -> None:
        inventory.stock_item(self.tenant, quantity=5, unit_cost="2.00")
        self.assert_refused()

    def test_a_priced_movement_fixes_it_when_the_item_has_no_cost(self) -> None:
        inventory.stock_item(self.tenant, quantity=5, unit_cost="2.00")
        with tenant_context(self.tenant.id):
            StockItem.objects.update(unit_cost=None)
        self.assert_refused()

    def test_fee_setup_does_not_fix_it(self) -> None:
        with tenant_context(self.tenant.id):
            FeeStructureFactory(
                tenant=self.tenant, academic_session=AcademicSessionFactory(tenant=self.tenant)
            )
        self.assert_allowed()

    def test_another_schools_money_does_not_fix_it(self) -> None:
        self.invoice(TenantFactory())
        self.assert_allowed()

    def test_the_same_currency_and_other_fields_still_save(self) -> None:
        self.invoice()

        response = self.client.patch(
            SETTINGS, {"currency": "usd", "timezone": "Asia/Karachi"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.tenant.refresh_from_db()
        self.assertEqual((self.tenant.currency, self.tenant.timezone), ("USD", "Asia/Karachi"))

    def test_a_code_outside_iso_4217_is_a_400(self) -> None:
        for code in ("ABC", "XXX", "XAU", "RS", "12A"):
            with self.subTest(code=code):
                response = self.change(code)
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(response.json()["error"]["details"][0]["field"], "currency")

    def test_the_tenant_row_is_locked_without_blocking_foreign_key_checks(self) -> None:
        with CaptureQueriesContext(connection) as captured:
            self.assert_allowed()

        locks = [
            query["sql"]
            for query in captured.captured_queries
            if 'FROM "tenants"' in query["sql"] and "FOR " in query["sql"]
        ]
        self.assertEqual(len(locks), 1, locks)
        self.assertIn("FOR NO KEY UPDATE", locks[0])

    def test_every_save_of_a_tenant_field_locks_the_tenant_row_first(self) -> None:
        for body in ({"name": "Renamed School"}, {"currency": "PKR"}):
            with self.subTest(body=body), CaptureQueriesContext(connection) as captured:
                response = self.client.patch(SETTINGS, body, format="json")
                self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

            locked = [
                table
                for query in captured.captured_queries
                for table in ("tenants", "tenant_settings")
                if f'FROM "{table}"' in query["sql"]
                and ("FOR UPDATE" in query["sql"] or "FOR NO KEY UPDATE" in query["sql"])
            ]
            self.assertEqual(locked[:2], ["tenants", "tenant_settings"])


class IsoCodesTests(SimpleTestCase):
    def test_the_list_holds_circulating_codes_only(self) -> None:
        self.assertEqual(len(ISO_4217_CODES), 155)
        self.assertLessEqual({"PKR", "USD", "EUR", "GBP", "AED", "XOF"}, ISO_4217_CODES)
        self.assertFalse({"XXX", "XTS", "XAU", "HRK", "BGN", "CLF"} & ISO_4217_CODES)
