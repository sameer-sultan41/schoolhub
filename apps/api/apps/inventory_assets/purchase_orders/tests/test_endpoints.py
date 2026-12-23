"""`/purchase-orders`: drafting and editing an order, its number, the list and access."""

from __future__ import annotations

import datetime
from decimal import Decimal
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.inventory_assets.models import (
    PurchaseOrder,
    PurchaseOrderItem,
    PurchaseOrderStatus,
    StockItem,
    StockItemStatus,
    SupplierStatus,
)
from apps.inventory_assets.tests.base import PURCHASE_ORDERS_URL, StockTestCase
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset_category,
    authenticate,
    campus,
    configure_inventory,
    disable_feature,
    expense_category,
    grant,
    grant_default_role,
    order_state,
    purchase_order,
    stock_item,
    supplier,
)
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VIEW, CREATE, UPDATE, APPROVE = (
    f"inventory.purchase-order.{action}" for action in ("view", "create", "update", "approve")
)
DRAFTS = "apps.inventory_assets.purchase_orders.services.drafts"

LARGEST = "9999999999.99"
UNKNOWN_SUPPLIER = "Choose an active supplier."
UNKNOWN_CAMPUS = "Choose a campus you can use."
UNKNOWN_EXPENSE_CATEGORY = "Unknown expense category."
UNKNOWN_ITEM = "Choose an existing stock item."
UNKNOWN_CATEGORY = "Choose an existing category."
LISTED_TWICE = "List each item once."
ASSET_QUANTITY = "Order a whole number of assets from 1 to 200."
LINE_TOO_LARGE = f"A line total cannot be above {LARGEST}."
TOTAL_TOO_LARGE = f"An order total cannot be above {LARGEST}."
NOT_DRAFT = "Only a draft can be changed."
ITEMS_NOT_ON_CAMPUS = (
    "The order has stock items that are not active on this campus. Replace those lines too."
)


class PurchaseOrderTestCase(StockTestCase):
    """The store buys ``self.paper`` and laptops from ``self.supplier``."""

    keys: tuple[str, ...] = (VIEW, CREATE, UPDATE)

    def setUp(self) -> None:
        super().setUp()
        self.allow(*self.keys)
        self.supplier = supplier(self.tenant, name="Paper House")
        self.paper = stock_item(self.tenant, name="Paper", unit="ream", campus=self.campus)
        self.laptops = asset_category(self.tenant, name="Laptops")
        self.header = {"supplier_id": str(self.supplier.pk), "campus_id": str(self.campus.pk)}

    def stock_line(self, item=None, quantity="10", unit_price="2.50", **fields) -> dict:
        return {
            "item_type": "stock_item",
            "stock_item_id": str((item or self.paper).pk),
            "quantity": quantity,
            "unit_price": unit_price,
        } | fields

    def asset_line(self, quantity="2", unit_price="1000", **fields) -> dict:
        return {
            "item_type": "asset",
            "asset_category_id": str(self.laptops.pk),
            "description": "Laptop 14 inch",
            "quantity": quantity,
            "unit_price": unit_price,
        } | fields

    def draft(self, *lines: dict, **fields):
        return self.draft_order(*lines, **(self.header | fields))

    def drafted(self, *lines: dict, **fields) -> dict:
        response = self.draft(*lines, **fields)
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()["data"]

    def edited(self, row: PurchaseOrder, **body) -> dict:
        response = self.edit_order(row, **body)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def stored_order(self, row: PurchaseOrder) -> PurchaseOrder:
        with tenant_context(self.tenant.id):
            return PurchaseOrder.objects.get(pk=row.pk)

    def lines_of(self, row: PurchaseOrder) -> list[PurchaseOrderItem]:
        with tenant_context(self.tenant.id):
            return list(PurchaseOrderItem.objects.filter(purchase_order=row).order_by("line_no"))

    def row_counts(self) -> tuple[int, int]:
        with tenant_context(self.tenant.id):
            return PurchaseOrder.objects.count(), PurchaseOrderItem.objects.count()

    def retrieve(self, row: PurchaseOrder):
        return self.client.get(f"{PURCHASE_ORDERS_URL}/{row.pk}")

    def ids(self, **params) -> list[str]:
        response = self.client.get(PURCHASE_ORDERS_URL, params)
        self.assertEqual(response.status_code, 200, response.content)
        return [row["id"] for row in response.json()["data"]]


class AccessTests(PurchaseOrderTestCase):
    keys = ()

    def test_each_action_needs_its_own_key(self) -> None:
        row = purchase_order(self.tenant, campus=self.campus)
        grant(UserFactory(tenant=self.tenant), APPROVE)  # Somebody the order can go to.

        def change(status, action, **body):
            return lambda: self.change_order(rows[status], action, **body)

        rows = {
            status: purchase_order(self.tenant, status=status)
            for status in ("draft", "pending_approval", "approved", "ordered")
        }
        rows["to reject"] = purchase_order(self.tenant, status="pending_approval")
        sends = (
            (VIEW, 200, lambda: self.client.get(PURCHASE_ORDERS_URL)),
            (VIEW, 200, lambda: self.retrieve(row)),
            (CREATE, 201, lambda: self.draft()),
            (UPDATE, 200, lambda: self.edit_order(row, notes="Urgent")),
            (UPDATE, 200, change("draft", "submit")),
            (APPROVE, 200, change("pending_approval", "approve")),
            (APPROVE, 200, change("to reject", "reject", decision_note="No")),
            (UPDATE, 200, change("approved", "order")),
            (UPDATE, 200, change("ordered", "cancel", cancel_reason="No")),
        )
        for key, expected, send in sends:
            with self.subTest(key):
                caller = UserFactory(tenant=self.tenant)
                authenticate(self.client, caller)
                self.allow(*{VIEW, CREATE, UPDATE, APPROVE} - {key}, user=caller)
                self.assertEqual(send().status_code, 403)
                self.allow(key, user=caller)
                self.assertEqual(send().status_code, expected)

    def test_default_roles(self) -> None:
        cases = (
            ("store_keeper", 200, 201, 200, 403),
            ("school_admin", 200, 403, 403, 200),
            ("school_owner", 200, 403, 403, 200),
            ("teacher", 403, 403, 403, 403),
        )
        row = purchase_order(self.tenant, campus=self.campus)
        for slug, read, create, update, decide in cases:
            with self.subTest(slug):
                caller = UserFactory(tenant=self.tenant)
                grant_default_role(caller, slug)
                authenticate(self.client, caller)
                self.assertEqual(self.client.get(PURCHASE_ORDERS_URL).status_code, read)
                self.assertEqual(self.retrieve(row).status_code, read)
                self.assertEqual(self.draft().status_code, create)
                self.assertEqual(self.edit_order(row, notes=slug).status_code, update)
                pending = purchase_order(self.tenant, status=PurchaseOrderStatus.PENDING_APPROVAL)
                approved = purchase_order(self.tenant, status=PurchaseOrderStatus.APPROVED)
                rejected = self.change_order(pending, "reject", decision_note="No")
                self.assertEqual(rejected.status_code, decide)
                self.assertEqual(self.change_order(approved, "order").status_code, update)
                pending = purchase_order(self.tenant, status=PurchaseOrderStatus.PENDING_APPROVAL)
                self.assertEqual(self.change_order(pending, "approve").status_code, decide)

    def test_the_module_switched_off_refuses(self) -> None:
        self.allow(VIEW, CREATE)
        self.assertEqual(self.draft().status_code, 201)
        disable_feature(self.tenant, "module.inventory")

        self.assertEqual(self.client.get(PURCHASE_ORDERS_URL).status_code, 403)
        self.assertEqual(self.draft().status_code, 403)
        self.assertEqual(self.row_counts(), (1, 0))

    def test_a_campus_role_reads_and_drafts_only_for_its_campus(self) -> None:
        elsewhere = campus(self.tenant)
        here = purchase_order(self.tenant, campus=self.campus)
        there = purchase_order(self.tenant, campus=elsewhere)
        keys = (VIEW, CREATE, UPDATE)
        grant(self.user, *keys, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        self.assertEqual(self.ids(), [str(here.pk)])
        self.assertEqual(self.retrieve(there).status_code, 404)
        self.assertEqual(self.edit_order(there, notes="Mine").status_code, 404)
        self.assertEqual(self.retrieve(here).status_code, 200)
        moved = self.edit_order(here, campus_id=str(elsewhere.pk), lines=[])
        self.assert_says(moved, campus_id=UNKNOWN_CAMPUS)
        self.assert_says(self.draft(campus_id=str(elsewhere.pk)), campus_id=UNKNOWN_CAMPUS)
        self.assertEqual(self.draft().status_code, 201)

    def test_an_edit_follows_the_scope_of_its_own_key(self) -> None:
        self.allow(VIEW)
        grant(self.user, UPDATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        there = purchase_order(self.tenant)

        self.assertEqual(self.retrieve(there).status_code, 200)
        self.assertEqual(self.edit_order(there, notes="Mine").status_code, 404)

    def test_an_order_is_not_deleted_or_replaced(self) -> None:
        self.allow_everything()
        row = purchase_order(self.tenant)
        url = f"{PURCHASE_ORDERS_URL}/{row.pk}"

        self.assertEqual(self.client.delete(url).status_code, 405)
        self.assertEqual(self.client.put(url, {}, format="json").status_code, 405)


class DraftTests(PurchaseOrderTestCase):
    def test_a_draft_is_stored_and_audited(self) -> None:
        category = expense_category(self.tenant)

        data = self.drafted(
            self.stock_line(quantity="3", unit_price="2.50"),
            self.asset_line(quantity="2", unit_price="1000"),
            expense_category_id=str(category.pk),
            expected_date="2027-01-15",
            tax_amount="12.50",
            notes="For the lab",
        )

        expected = self.header | {
            "supplier_name": "Paper House",
            "campus_name": self.campus.name,
            "expense_category_id": str(category.pk),
            "status": "draft",
            "expected_date": "2027-01-15",
            "tax_amount": "12.50",
            "notes": "For the lab",
            "submitted_by": None,
            "approval_tier": None,
            "decision_note": "",
            "created_by": str(self.user.pk),
        }
        self.assertEqual({field: data[field] for field in expected}, expected)
        paper, laptops = data["lines"]
        expected_paper = {
            "line_no": 1,
            "item_type": "stock_item",
            "stock_item_id": str(self.paper.pk),
            "stock_item_name": "Paper",
            "unit": "ream",
            "asset_category_id": None,
            "description": "",
            "quantity": "3.00",
            "received_quantity": "0.00",
        }
        self.assertEqual({field: paper[field] for field in expected_paper}, expected_paper)
        expected_laptops = {
            "line_no": 2,
            "item_type": "asset",
            "stock_item_id": None,
            "stock_item_name": None,
            "asset_category_id": str(self.laptops.pk),
            "asset_category_name": "Laptops",
            "description": "Laptop 14 inch",
            "unit_price": "1000.00",
        }
        self.assertEqual({field: laptops[field] for field in expected_laptops}, expected_laptops)
        with tenant_context(self.tenant.id):
            row = PurchaseOrder.objects.get()
        self.assertEqual(self.retrieve(row).json()["data"], data)
        self.assertEqual(self.audit_entry("create", row).after["po_no"], row.po_no)

    def test_totals_come_from_lines_not_the_client(self) -> None:
        forged = {"subtotal": "1", "total_amount": "1", "status": "approved", "po_no": "MINE"}
        lines = (
            self.stock_line(quantity="3", unit_price="2.50", line_total="1"),
            self.asset_line(quantity="2", unit_price="1000", received_quantity="2"),
        )

        created = self.drafted(*lines, tax_amount="12.50", **forged)
        with tenant_context(self.tenant.id):
            row = PurchaseOrder.objects.get()
        edited = self.edited(row, lines=lines, notes="Again", **forged)

        for name, data in (("create", created), ("edit", edited)):
            with self.subTest(name):
                kept = [(line["line_total"], line["received_quantity"]) for line in data["lines"]]
                self.assertEqual(kept, [("7.50", "0.00"), ("2000.00", "0.00")])
                self.assertEqual((data["subtotal"], data["total_amount"]), ("2007.50", "2020.00"))
                self.assertEqual((data["status"], data["po_no"]), ("draft", row.po_no))
        self.assertNotEqual(row.po_no, "MINE")

    def test_a_line_total_is_rounded_to_the_cent(self) -> None:
        data = self.drafted(
            self.stock_line(quantity="0.50", unit_price="0.25"),
            self.asset_line(quantity="1", unit_price="0"),
        )

        self.assertEqual([line["line_total"] for line in data["lines"]], ["0.13", "0.00"])
        self.assertEqual(data["total_amount"], "0.13")

    def test_a_draft_may_have_no_lines(self) -> None:
        data = self.drafted()

        self.assertEqual((data["lines"], data["total_amount"]), ([], "0.00"))

    def test_line_needs_a_stock_item_or_an_asset_category_with_description(self) -> None:
        paper, laptops = str(self.paper.pk), str(self.laptops.pk)
        lines = (
            self.stock_line(stock_item_id=None),
            self.stock_line(asset_category_id=laptops),
            self.stock_line(stock_item(self.tenant, campus=self.campus), description="A4"),
            self.asset_line(asset_category_id=None),
            self.asset_line(description="  "),
            self.asset_line(stock_item_id=paper),
        )

        self.assert_says(
            self.draft(*lines),
            lines__0__stock_item_id=UNKNOWN_ITEM,
            lines__1__asset_category_id="A stock item line names no category.",
            lines__2__description="A stock item line has no description.",
            lines__3__asset_category_id=UNKNOWN_CATEGORY,
            lines__4__description="Describe the asset to buy.",
            lines__5__stock_item_id="An asset line names no stock item.",
        )
        self.assertEqual(self.row_counts(), (0, 0))

    def test_stock_line_must_be_on_the_orders_campus(self) -> None:
        far = stock_item(self.tenant, campus=campus(self.tenant))
        row = purchase_order(self.tenant, campus=self.campus)

        for response in (
            self.draft(self.stock_line(far)),
            self.edit_order(row, lines=[self.stock_line(far)]),
        ):
            self.assert_says(response, lines__0__stock_item_id=UNKNOWN_ITEM)
        self.drafted(self.stock_line(far), campus_id=str(far.campus_id))

    def test_an_unusable_item_or_category_is_refused_like_an_unknown_one(self) -> None:
        now = timezone.now()
        here = {"campus": self.campus}
        lines = (
            self.stock_line(stock_item_id=str(self.tenant.pk)),
            self.stock_line(stock_item(self.tenant, deleted_at=now, **here)),
            self.stock_line(stock_item(self.tenant, status=StockItemStatus.INACTIVE, **here)),
            self.asset_line(asset_category_id=str(self.tenant.pk)),
            self.asset_line(asset_category_id=str(asset_category(self.tenant, deleted_at=now).pk)),
        )

        self.assert_says(
            self.draft(*lines),
            lines__0__stock_item_id=UNKNOWN_ITEM,
            lines__1__stock_item_id=UNKNOWN_ITEM,
            lines__2__stock_item_id=UNKNOWN_ITEM,
            lines__3__asset_category_id=UNKNOWN_CATEGORY,
            lines__4__asset_category_id=UNKNOWN_CATEGORY,
        )

    def test_asset_line_quantity_must_be_whole_and_at_most_200(self) -> None:
        for quantity in ("1.50", "201"):
            with self.subTest(quantity):
                response = self.draft(self.asset_line(quantity=quantity))
                self.assert_says(response, lines__0__quantity=ASSET_QUANTITY)
        self.assertEqual(self.row_counts(), (0, 0))

        self.drafted(self.asset_line(quantity="200"), self.stock_line(quantity="200.50"))

    def test_a_stock_item_is_listed_once_and_asset_lines_may_repeat(self) -> None:
        refused = self.draft(self.stock_line(), self.asset_line(), self.stock_line(quantity="1"))
        self.assert_says(refused, lines__2__stock_item_id=LISTED_TWICE)

        self.drafted(self.stock_line(), self.asset_line(), self.asset_line())

    def test_malformed_input_is_refused(self) -> None:
        cases = (
            {"lines": [self.stock_line(quantity="0")]},
            {"lines": [self.stock_line(quantity="1.001")]},
            {"lines": [self.stock_line(unit_price="-1")]},
            {"lines": [self.stock_line(item_type="service")]},
            {"lines": [self.asset_line(description="x" * 201)]},
            {"lines": [self.asset_line()] * 101},
            {"lines": None},
            {"tax_amount": "-0.01"},
            {"notes": "x" * 2001},
            {"supplier_id": None},
        )
        row = purchase_order(self.tenant, campus=self.campus)
        for change in cases:
            with self.subTest(list(change)):
                body = self.header | change
                created = self.client.post(PURCHASE_ORDERS_URL, body, format="json")
                self.assertEqual(created.status_code, 400, created.content)
                self.assertEqual(self.edit_order(row, **change).status_code, 400)
        for field in self.header:
            with self.subTest(missing=field):
                body = {name: value for name, value in self.header.items() if name != field}
                response = self.client.post(PURCHASE_ORDERS_URL, body, format="json")
                self.assertEqual(response.status_code, 400)
                self.assertEqual(self.field_errors(response), {field})
        self.assertEqual(self.row_counts(), (1, 1))

        self.drafted(*[self.asset_line()] * 100)

    def test_a_total_the_column_cannot_hold_is_refused(self) -> None:
        other = stock_item(self.tenant, campus=self.campus)
        largest = self.stock_line(quantity=LARGEST, unit_price="1")
        too_large = self.stock_line(quantity=LARGEST, unit_price="2")
        row = purchase_order(self.tenant, campus=self.campus)

        for send in (self.draft, lambda *lines, **body: self.edit_order(row, lines=lines, **body)):
            self.assert_says(send(too_large), lines__0__line_total=LINE_TOO_LARGE)
            both = send(largest, self.stock_line(other, quantity="0.01", unit_price="1"))
            self.assert_says(both, total_amount=TOTAL_TOO_LARGE)
            self.assert_says(send(largest, tax_amount="0.01"), total_amount=TOTAL_TOO_LARGE)
        self.assertEqual(self.row_counts(), (1, 1))

        self.assertEqual(self.drafted(largest)["total_amount"], LARGEST)

    def test_an_unusable_reference_is_refused_on_its_own_field(self) -> None:
        now = timezone.now()
        inactive = supplier(self.tenant, status=SupplierStatus.INACTIVE)
        nobody = self.tenant.pk
        cases = (
            ("supplier_id", nobody, UNKNOWN_SUPPLIER),
            ("supplier_id", inactive.pk, UNKNOWN_SUPPLIER),
            ("supplier_id", supplier(self.tenant, deleted_at=now).pk, UNKNOWN_SUPPLIER),
            ("campus_id", nobody, UNKNOWN_CAMPUS),
            ("expense_category_id", nobody, UNKNOWN_EXPENSE_CATEGORY),
        )
        row = purchase_order(self.tenant, campus=self.campus, lines=[])
        for field, value, issue in cases:
            with self.subTest(field, value=value):
                self.assert_says(self.draft(**{field: str(value)}), **{field: issue})
                self.assert_says(self.edit_order(row, **{field: str(value)}), **{field: issue})
        self.assertEqual(self.row_counts(), (1, 0))

    def test_one_bad_line_writes_nothing(self) -> None:
        row = purchase_order(self.tenant, campus=self.campus)
        (kept,) = self.lines_of(row)
        lines = [self.stock_line(), self.asset_line(quantity="1.50")]

        created = self.draft(*lines)
        edited = self.edit_order(row, notes="New", lines=lines)

        for response in (created, edited):
            self.assert_says(response, lines__1__quantity=ASSET_QUANTITY)
        self.assertEqual(self.row_counts(), (1, 1))
        self.assertEqual([line.pk for line in self.lines_of(row)], [kept.pk])
        self.assertEqual(self.stored_order(row).notes, "")

    def write_query_counts(self, lines: list[dict]) -> tuple[int, int, int]:
        """Queries of a create, a read and an edit of an order with ``lines``."""
        with CaptureQueriesContext(connection) as creating:
            order_id = self.drafted(*lines)["id"]
        with tenant_context(self.tenant.id):
            row = PurchaseOrder.objects.get(pk=order_id)
        with CaptureQueriesContext(connection) as reading:
            self.assertEqual(self.retrieve(row).status_code, 200)
        reversed_lines = lines[::-1]
        with CaptureQueriesContext(connection) as editing:
            self.edited(row, lines=reversed_lines)
        return len(creating), len(reading), len(editing)

    def test_twenty_lines_take_as_many_queries_as_two(self) -> None:
        def lines(pairs: int) -> list[dict]:
            made = []
            for _ in range(pairs):
                item = stock_item(self.tenant, campus=self.campus)
                category = str(asset_category(self.tenant).pk)
                made += [self.stock_line(item), self.asset_line(asset_category_id=category)]
            return made

        two, twenty = lines(1), lines(10)
        self.write_query_counts(two)  # Fills the permission and feature caches.

        self.assertEqual(self.write_query_counts(two), self.write_query_counts(twenty))


class NumberTests(PurchaseOrderTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.year = self.tenant.local_date().year

    def test_po_number_follows_the_pattern_and_never_repeats(self) -> None:
        first = self.drafted()
        with tenant_context(self.tenant.id):
            PurchaseOrder.objects.filter(pk=first["id"]).update(deleted_at=timezone.now())
        second = self.drafted()
        configure_inventory(self.tenant, po_no_pattern="LHR/{seq:03d}")
        third = self.drafted()

        self.assertEqual(first["po_no"], f"PO-{self.year}-00001")
        self.assertEqual(second["po_no"], f"PO-{self.year}-00002")
        self.assertRegex(third["po_no"], r"^LHR/\d{3}$")

    def test_a_number_already_taken_is_skipped(self) -> None:
        purchase_order(self.tenant, po_no=f"PO-{self.year}-00001", deleted_at=timezone.now())
        purchase_order(self.tenant, po_no=f"po-{self.year}-00002")

        self.assertEqual(self.drafted()["po_no"], f"PO-{self.year}-00003")

    def test_a_refused_draft_uses_no_number(self) -> None:
        self.assert_refused(self.draft(self.asset_line(quantity="201")), "lines.0.quantity")

        self.assertEqual(self.drafted()["po_no"], f"PO-{self.year}-00001")

    def test_a_number_taken_at_the_last_moment_is_refused(self) -> None:
        purchase_order(self.tenant, po_no="PO-1")

        with mock.patch(f"{DRAFTS}.allocate_unused", return_value=["po-1"]):
            response = self.draft(self.stock_line())

        message = "The next order number was just taken by another order. Try again."
        self.assert_says(response, po_no=message)
        self.assertEqual(self.row_counts(), (1, 1))


class EditTests(PurchaseOrderTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.row = purchase_order(
            self.tenant,
            supplier=self.supplier,
            campus=self.campus,
            lines=[
                {"stock_item": self.paper, "quantity": 10, "unit_price": "2.50"},
                {"asset_category": self.laptops, "description": "Laptop", "quantity": 1},
            ],
        )

    def assert_unchanged(self) -> None:
        stored = self.stored_order(self.row)
        for field in ("notes", "supplier_id", "campus_id", "total_amount", "updated_at"):
            self.assertEqual(getattr(stored, field), getattr(self.row, field), field)
        self.assertEqual(len(self.lines_of(self.row)), 2)

    def test_lines_replace_the_old_ones_and_leave_no_old_row(self) -> None:
        old = {line.pk for line in self.lines_of(self.row)}

        data = self.edited(self.row, lines=[self.asset_line(quantity="3", unit_price="100")])

        self.assertEqual([line["quantity"] for line in data["lines"]], ["3.00"])
        self.assertEqual((data["subtotal"], data["total_amount"]), ("300.00", "300.00"))
        (line,) = self.lines_of(self.row)
        self.assertNotIn(line.pk, old)
        self.assertEqual(self.row_counts(), (1, 1))
        self.assertEqual(self.edited(self.row, lines=[])["total_amount"], "0.00")
        self.assertEqual(self.row_counts(), (1, 0))

    def test_an_edit_without_lines_keeps_them(self) -> None:
        old = [line.pk for line in self.lines_of(self.row)]

        data = self.edited(self.row, tax_amount="1.50")

        self.assertEqual([line["id"] for line in data["lines"]], [str(pk) for pk in old])
        self.assertEqual((data["subtotal"], data["total_amount"]), ("27.50", "29.00"))
        self.assertEqual(self.stored_order(self.row).total_amount, Decimal(29))

    def test_lines_are_locked_after_submission(self) -> None:
        bodies = ({"lines": []}, {"notes": "Late"}, {"supplier_id": str(self.supplier.pk)}, {})
        for status in PurchaseOrderStatus.values:
            if status == PurchaseOrderStatus.DRAFT:
                continue
            with tenant_context(self.tenant.id):
                PurchaseOrder.objects.filter(pk=self.row.pk).update(**order_state(status))
            for body in bodies:
                with self.subTest(status, body=body):
                    self.assert_says(self.edit_order(self.row, **body), status=NOT_DRAFT)
        self.assert_unchanged()

    def test_moving_the_campus_needs_new_stock_lines(self) -> None:
        elsewhere = campus(self.tenant)
        there = {"campus_id": str(elsewhere.pk)}

        refused = self.edit_order(self.row, **there)
        self.assert_says(refused, campus_id=ITEMS_NOT_ON_CAMPUS)
        old_line = self.edit_order(self.row, **there, lines=[self.stock_line()])
        self.assert_says(old_line, lines__0__stock_item_id=UNKNOWN_ITEM)
        self.assert_unchanged()

        item = stock_item(self.tenant, campus=elsewhere)
        moved = self.edited(self.row, **there, lines=[self.stock_line(item)])
        self.assertEqual(moved["campus_id"], there["campus_id"])
        self.assertEqual(moved["campus_name"], elsewhere.name)

    def test_a_kept_item_that_is_inactive_on_the_new_campus_blocks_the_move(self) -> None:
        elsewhere = campus(self.tenant)
        with tenant_context(self.tenant.id):
            StockItem.objects.filter(pk=self.paper.pk).update(
                campus_id=elsewhere.pk, status=StockItemStatus.INACTIVE
            )

        refused = self.edit_order(self.row, campus_id=str(elsewhere.pk))

        self.assert_says(refused, campus_id=ITEMS_NOT_ON_CAMPUS)
        self.assert_unchanged()

    def test_an_order_of_assets_only_moves_campus_with_its_lines(self) -> None:
        laptops = [{"asset_category": self.laptops, "description": "Laptop"}]
        row = purchase_order(self.tenant, campus=self.campus, lines=laptops)
        elsewhere = campus(self.tenant)

        data = self.edited(row, campus_id=str(elsewhere.pk))

        self.assertEqual((data["campus_id"], len(data["lines"])), (str(elsewhere.pk), 1))

    def test_a_reference_that_did_not_change_is_not_checked_again(self) -> None:
        with tenant_context(self.tenant.id):
            self.supplier.status = SupplierStatus.INACTIVE
            self.supplier.save(update_fields=["status"])

        data = self.edited(self.row, supplier_id=str(self.supplier.pk), notes="Call first")

        self.assertEqual(data["notes"], "Call first")

    def test_lines_that_did_not_change_are_not_checked_again(self) -> None:
        with tenant_context(self.tenant.id):
            StockItem.objects.filter(pk=self.paper.pk).update(status=StockItemStatus.INACTIVE)
        kept = [line.pk for line in self.lines_of(self.row)]
        laptop = self.asset_line(quantity="1", unit_price="2.50", description="Laptop")

        data = self.edited(self.row, notes="Call first", lines=[self.stock_line(), laptop])

        self.assertEqual(data["notes"], "Call first")
        self.assertEqual([line.pk for line in self.lines_of(self.row)], kept)
        changed = self.edit_order(self.row, lines=[self.stock_line(quantity="11"), laptop])
        self.assert_says(changed, lines__0__stock_item_id=UNKNOWN_ITEM)

    def test_an_edit_is_audited_with_only_what_changed(self) -> None:
        self.edited(self.row, supplier_id=str(self.supplier.pk), notes="Call first")

        entry = self.audit_entry("update", self.row)
        self.assertEqual((entry.before, entry.after), ({"notes": ""}, {"notes": "Call first"}))
        stored = self.stored_order(self.row)
        self.assertEqual((stored.notes, stored.updated_by), ("Call first", self.user.pk))

    def test_replaced_lines_are_audited_old_and_new(self) -> None:
        self.edited(self.row, lines=[self.stock_line(quantity="4", unit_price="2.50")])

        entry = self.audit_entry("update", self.row)
        self.assertEqual(set(entry.after), {"lines", "subtotal", "total_amount"})
        for name, side, quantities, total in (
            ("before", entry.before, [10, 1], "27.50"),
            ("after", entry.after, [4], "10.00"),
        ):
            with self.subTest(name):
                self.assertEqual([Decimal(line["quantity"]) for line in side["lines"]], quantities)
                self.assertEqual(side["lines"][0]["stock_item_id"], str(self.paper.pk))
                self.assertEqual(side["total_amount"], total)

    def test_an_edit_that_changes_nothing_writes_nothing(self) -> None:
        kept = [line.pk for line in self.lines_of(self.row)]
        same_lines = [
            self.stock_line(quantity="10", unit_price="2.50"),
            self.asset_line(quantity="1", unit_price="2.50", description="Laptop"),
        ]
        for body in ({}, {"notes": "", "tax_amount": "0"}, {"lines": same_lines}):
            with self.subTest(list(body)):
                self.edited(self.row, **body)

        self.assert_unchanged()
        self.assertEqual([line.pk for line in self.lines_of(self.row)], kept)
        with tenant_context(self.tenant.id):
            self.assertFalse(AuditLog.objects.filter(resource_id=str(self.row.pk)).exists())

    def test_an_unknown_order_is_not_found(self) -> None:
        for order_id in (self.tenant.pk, "not-an-id"):
            with self.subTest(order_id):
                url = f"{PURCHASE_ORDERS_URL}/{order_id}"
                self.assertEqual(self.client.get(url).status_code, 404)
                self.assertEqual(self.client.patch(url, {}, format="json").status_code, 404)


class ListTests(PurchaseOrderTestCase):
    keys = (VIEW,)

    def test_a_row_shows_the_order_without_its_lines(self) -> None:
        laptops = {"asset_category": self.laptops, "description": "Laptop"}
        row = purchase_order(
            self.tenant,
            supplier=self.supplier,
            campus=self.campus,
            lines=[{"stock_item": self.paper}, laptops, laptops],
        )

        (listed,) = self.client.get(PURCHASE_ORDERS_URL).json()["data"]

        expected = {
            "id": str(row.pk),
            "po_no": row.po_no,
            "supplier_name": "Paper House",
            "campus_name": self.campus.name,
            "status": "draft",
            "total_amount": "75.00",
            "line_count": 3,
        }
        self.assertEqual({field: listed[field] for field in expected}, expected)
        self.assertNotIn("lines", listed)

    def test_the_list_filters_searches_and_orders(self) -> None:
        first = purchase_order(
            self.tenant,
            supplier=self.supplier,
            campus=self.campus,
            po_no="PO-1",
            lines=[{"stock_item": self.paper, "quantity": 100}],
            expected_date=datetime.date(2027, 1, 1),
        )
        second = purchase_order(
            self.tenant,
            supplier=supplier(self.tenant, name="Laptop World"),
            status=PurchaseOrderStatus.CANCELED,
            po_no="PO-2",
            expected_date=datetime.date(2027, 2, 1),
        )
        cases = (
            ({"status": "draft"}, first),
            ({"status": "canceled"}, second),
            ({"supplier_id": str(self.supplier.pk)}, first),
            ({"campus_id": str(second.campus_id)}, second),
            ({"search": "po-1"}, first),
            ({"search": "laptop"}, second),
        )
        for params, expected in cases:
            with self.subTest(params):
                self.assertEqual(self.ids(**params), [str(expected.pk)])

        oldest_first = [str(first.pk), str(second.pk)]
        self.assertEqual(self.ids(), oldest_first[::-1])
        for ordering in ("created_at", "expected_date", "-total_amount", "po_no"):
            with self.subTest(ordering):
                self.assertEqual(self.ids(ordering=ordering), oldest_first)

    def list_query_count(self, rows: int) -> int:
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(len(self.ids()), rows)
        return len(queries)

    def test_list_query_count_is_constant(self) -> None:
        purchase_order(self.tenant)
        self.list_query_count(1)  # Fills the permission and feature caches.
        one = self.list_query_count(1)
        for _ in range(3):
            purchase_order(self.tenant)

        self.assertEqual(self.list_query_count(4), one)
