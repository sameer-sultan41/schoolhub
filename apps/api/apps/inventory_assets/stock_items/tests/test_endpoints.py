"""`/stock-items`: create, edit, list, and what may not be changed."""

from __future__ import annotations

import uuid
from decimal import Decimal

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.inventory_assets.models import StockItem, StockItemStatus
from apps.inventory_assets.stock_items.services import UNIT_ON_ORDER
from apps.inventory_assets.tests.base import CAMPUSES_URL, STOCK_ITEMS_URL, StockTestCase
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset_category,
    authenticate,
    campus,
    disable_feature,
    grant,
    grant_default_role,
    purchase_order,
    stock_adjustment,
    stock_audit,
    stock_item,
    stock_request,
)
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VIEW = "inventory.stock-item.view"
CREATE = "inventory.stock-item.create"
UPDATE = "inventory.stock-item.update"


class StockItemTestCase(StockTestCase):
    def create(self, **body):
        body = {"name": "Paper", "unit": "ream", "campus_id": str(self.campus.pk)} | body
        return self.client.post(STOCK_ITEMS_URL, body, format="json")

    def patch(self, item: StockItem, **body):
        return self.client.patch(f"{STOCK_ITEMS_URL}/{item.pk}", body, format="json")

    def created(self, response) -> StockItem:
        self.assertEqual(response.status_code, 201, response.content)
        with tenant_context(self.tenant.id):
            return StockItem.objects.get(pk=response.json()["data"]["id"])

    def item_count(self) -> int:
        with tenant_context(self.tenant.id):
            return StockItem.objects.count()


class StockItemPermissionTests(StockItemTestCase):
    def test_each_action_needs_its_own_key(self) -> None:
        item = stock_item(self.tenant, campus=self.campus)
        detail = f"{STOCK_ITEMS_URL}/{item.pk}"
        cases = (
            (VIEW, lambda: self.client.get(STOCK_ITEMS_URL), 200),
            (VIEW, lambda: self.client.get(detail), 200),
            (CREATE, self.create, 201),
            (UPDATE, lambda: self.patch(item, name="New"), 200),
        )
        for key, send, expected in cases:
            with self.subTest(key):
                caller = UserFactory(tenant=self.tenant)
                authenticate(self.client, caller)
                self.allow(*({VIEW, CREATE, UPDATE} - {key}), user=caller)
                self.assertEqual(send().status_code, 403)
                self.allow(key, user=caller)
                self.assertEqual(send().status_code, expected)

    def test_default_roles(self) -> None:
        cases = (
            ("store_keeper", 200, 201),
            ("school_admin", 200, 403),
            ("school_owner", 200, 403),
            ("teacher", 403, 403),
        )
        for slug, read, write in cases:
            with self.subTest(slug):
                caller = UserFactory(tenant=self.tenant)
                grant_default_role(caller, slug)
                authenticate(self.client, caller)
                self.assertEqual(self.client.get(STOCK_ITEMS_URL).status_code, read)
                self.assertEqual(self.create(name=slug).status_code, write)

    def test_the_module_switched_off_refuses(self) -> None:
        self.allow_everything()
        disable_feature(self.tenant, "module.inventory")

        self.assertEqual(self.client.get(STOCK_ITEMS_URL).status_code, 403)
        self.assertEqual(self.create().status_code, 403)

    def test_an_item_is_never_deleted(self) -> None:
        self.allow_everything()
        item = stock_item(self.tenant)

        response = self.client.delete(f"{STOCK_ITEMS_URL}/{item.pk}")

        self.assertEqual(response.status_code, 405)

    def test_an_item_of_a_campus_out_of_scope_is_404(self) -> None:
        elsewhere = stock_item(self.tenant, name="Elsewhere")
        here = stock_item(self.tenant, name="Here", campus=self.campus)
        grant(self.user, VIEW, UPDATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        self.assertEqual(self.names(self.client.get(STOCK_ITEMS_URL)), ["Here"])
        for item, expected in ((elsewhere, 404), (here, 200)):
            with self.subTest(item.name):
                url = f"{STOCK_ITEMS_URL}/{item.pk}"
                self.assertEqual(self.client.get(url).status_code, expected)
                self.assertEqual(self.patch(item, storage_location="A1").status_code, expected)
        self.assertEqual(self.stored(elsewhere).storage_location, "")


class CreateStockItemTests(StockItemTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, CREATE)

    def test_create_stores_the_fields_and_audits(self) -> None:
        category = asset_category(self.tenant)

        item = self.created(
            self.create(
                sku="P-1",
                asset_category_id=str(category.pk),
                storage_location="Shelf 2",
                reorder_level="5.50",
            )
        )

        self.assertEqual((item.name, item.sku, item.unit), ("Paper", "P-1", "ream"))
        self.assertEqual((item.asset_category_id, item.campus_id), (category.pk, self.campus.pk))
        self.assertEqual((item.storage_location, item.reorder_level), ("Shelf 2", Decimal("5.5")))
        self.assertEqual((item.current_quantity, item.unit_cost), (0, None))
        self.assertEqual((item.created_by, item.status), (self.user.pk, "active"))
        self.assertEqual(self.movements_of(item), [])
        self.assertEqual(self.audit_entry("create", item).after["name"], "Paper")

    def test_opening_quantity_is_recorded_as_a_movement(self) -> None:
        response = self.create(opening_quantity="12.50")

        item = self.created(response)
        (movement,) = self.movements_of(item)
        self.assertEqual(movement.movement_type, "adjustment")
        self.assertEqual(movement.reason, "Opening balance")
        self.assertTrue(movement.is_opening)
        self.assertEqual(movement.quantity_delta, Decimal("12.5"))
        self.assertEqual(movement.created_by, self.user.pk)
        self.assertEqual(item.current_quantity, Decimal("12.5"))
        self.assertEqual(response.json()["data"]["current_quantity"], "12.50")
        self.assertEqual(self.audit_entry("create", item).after["current_quantity"], "12.50")
        self.assertEqual(self.audit_entry("create", movement).after["balance_after"], "12.50")

    def test_opening_balance_sets_the_unit_cost(self) -> None:
        item = self.created(self.create(opening_quantity="10", opening_unit_cost="4.25"))

        (movement,) = self.movements_of(item)
        self.assertEqual(item.unit_cost, Decimal("4.25"))
        self.assertEqual(movement.unit_cost, Decimal("4.25"))
        self.assertEqual(movement.average_cost_after, Decimal("4.25"))

    def test_an_opening_cost_needs_an_opening_quantity(self) -> None:
        for quantity in ({}, {"opening_quantity": "0"}):
            with self.subTest(quantity):
                response = self.create(opening_unit_cost="4.25", **quantity)
                self.assert_refused(response, "opening_unit_cost")
        self.assertEqual(self.item_count(), 0)

    def test_the_balance_and_cost_sent_on_create_are_ignored(self) -> None:
        item = self.created(self.create(current_quantity="99", unit_cost="9"))

        self.assertEqual((item.current_quantity, item.unit_cost), (0, None))

    def test_item_without_a_campus_is_refused(self) -> None:
        for body in ({"name": "Paper", "unit": "ream"}, {"campus_id": None}):
            with self.subTest(body):
                response = (
                    self.create(**body)
                    if "campus_id" in body
                    else self.client.post(STOCK_ITEMS_URL, body, format="json")
                )
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {"campus_id"})
        self.assertEqual(self.item_count(), 0)

    def test_an_inactive_campus_is_refused(self) -> None:
        closed = campus(self.tenant, is_active=False)

        self.assert_refused(self.create(campus_id=str(closed.pk)), "campus_id")
        self.assertEqual(self.item_count(), 0)

    def test_a_campus_out_of_the_callers_reach_is_refused(self) -> None:
        keeper = UserFactory(tenant=self.tenant)
        grant(keeper, VIEW, CREATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, keeper)

        self.assert_refused(self.create(campus_id=str(campus(self.tenant).pk)), "campus_id")
        self.assertEqual(self.create().status_code, 201)

    def test_negative_amounts_are_refused(self) -> None:
        for field in ("reorder_level", "opening_quantity", "opening_unit_cost"):
            with self.subTest(field):
                response = self.create(**{field: "-1"})
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {field})

    def test_same_sku_allowed_on_two_campuses_not_one(self) -> None:
        annex = campus(self.tenant)

        self.assertEqual(self.create(sku="Pen-1").status_code, 201)
        self.assertEqual(self.create(sku="Pen-1", campus_id=str(annex.pk)).status_code, 201)
        self.assert_refused(self.create(sku="PEN-1"), "sku")
        self.assertEqual(self.item_count(), 2)

    def test_items_without_an_sku_do_not_clash(self) -> None:
        for _ in range(2):
            self.assertEqual(self.create().status_code, 201)


class UpdateStockItemTests(StockItemTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, UPDATE)
        self.item = stock_item(
            self.tenant, campus=self.campus, name="Paper", sku="P-1", quantity=10, unit_cost=5
        )

    def test_the_descriptive_fields_change_and_are_audited(self) -> None:
        category = asset_category(self.tenant)

        response = self.patch(
            self.item,
            name="A4 paper",
            sku="P-2",
            asset_category_id=str(category.pk),
            storage_location="Shelf 3",
            reorder_level="4",
            status="inactive",
        )

        self.assertEqual(response.status_code, 200, response.content)
        stored = self.stored(self.item)
        self.assertEqual((stored.name, stored.sku), ("A4 paper", "P-2"))
        self.assertEqual((stored.asset_category_id, stored.reorder_level), (category.pk, 4))
        self.assertEqual((stored.storage_location, stored.status), ("Shelf 3", "inactive"))
        self.assertEqual(self.holding(self.item), (10, 5))
        entry = self.audit_entry("update", self.item)
        self.assertEqual((entry.before["name"], entry.after["name"]), ("Paper", "A4 paper"))

    def test_quantity_cannot_be_patched_on_the_item(self) -> None:
        response = self.patch(self.item, current_quantity="99", unit_cost="1", name="Renamed")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.stored(self.item).name, "Renamed")
        self.assertEqual(self.holding(self.item), (10, 5))
        self.assertEqual(len(self.movements_of(self.item)), 1)

    def test_the_opening_fields_are_refused_on_an_edit(self) -> None:
        for field in ("opening_quantity", "opening_unit_cost"):
            with self.subTest(field):
                self.assert_refused(self.patch(self.item, **{field: "5"}), field)
        self.assertEqual(self.holding(self.item), (10, 5))

    def test_the_campus_cannot_change(self) -> None:
        annex = campus(self.tenant)

        self.assert_refused(self.patch(self.item, campus_id=str(annex.pk)), "campus_id")
        self.assertEqual(self.stored(self.item).campus_id, self.campus.pk)
        same = self.patch(self.item, campus_id=str(self.campus.pk))
        self.assertEqual(same.status_code, 200, same.content)

    def test_the_unit_is_fixed_once_the_item_has_a_movement(self) -> None:
        unused = stock_item(self.tenant, campus=self.campus)

        self.assert_refused(self.patch(self.item, unit="box"), "unit")
        self.assertEqual(self.patch(self.item, unit="pcs").status_code, 200)
        self.assertEqual(self.patch(unused, unit="box").status_code, 200)
        self.assertEqual(self.stored(self.item).unit, "pcs")
        self.assertEqual(self.stored(unused).unit, "box")

    def test_the_unit_is_fixed_while_the_item_is_on_an_open_order(self) -> None:
        cases = {
            "draft": True,
            "pending_approval": False,
            "approved": False,
            "ordered": False,
            "partially_received": False,
            "canceled": True,
        }
        for status, allowed in cases.items():
            with self.subTest(status):
                item = stock_item(self.tenant, campus=self.campus, unit="ream")
                purchase_order(self.tenant, lines=[{"stock_item": item}], status=status)

                response = self.patch(item, unit="box")

                if allowed:
                    self.assertEqual(response.status_code, 200, response.content)
                else:
                    self.assert_says(response, unit=UNIT_ON_ORDER)
                self.assertEqual(self.stored(item).unit, "box" if allowed else "ream")
                self.assertEqual(self.patch(item, name="Renamed").status_code, 200)

    def assert_unit_edit(self, item: StockItem, refusal: str | None) -> None:
        response = self.patch(item, unit="box")
        if refusal is None:
            self.assertEqual(response.status_code, 200, response.content)
        else:
            self.assert_says(response, unit=refusal)
        self.assertEqual(self.stored(item).unit, "pcs" if refusal else "box")

    def test_the_unit_is_fixed_while_the_item_is_on_an_open_request(self) -> None:
        on_request = "The unit is fixed while the item is on an open stock request."
        cases = {
            "submitted": on_request,
            "approved": on_request,
            "partially_issued": on_request,
            "rejected": None,
            "issued": None,
            "canceled": None,
        }
        for status, refusal in cases.items():
            with self.subTest(status):
                item = stock_item(self.tenant, campus=self.campus)
                stock_request(self.tenant, lines=[(item, 4)], status=status)
                self.assert_unit_edit(item, refusal)

    def test_the_unit_is_fixed_while_an_adjustment_is_pending(self) -> None:
        rejected = {
            "status": "rejected",
            "decided_by": uuid.uuid4(),
            "decided_at": timezone.now(),
            "decision_note": "No",
        }
        cases = (
            ({}, "The unit is fixed while the item has a pending adjustment."),
            (rejected, None),
        )
        for fields, refusal in cases:
            with self.subTest(refusal=refusal):
                item = stock_item(self.tenant, campus=self.campus)
                stock_adjustment(self.tenant, stock_item=item, quantity_delta=10, **fields)
                self.assert_unit_edit(item, refusal)

    def test_the_unit_is_fixed_while_the_item_is_counted_on_an_open_audit(self) -> None:
        counted = "The unit is fixed while the item is counted on an open stock audit."
        cases = (
            ("counting", 8, counted),
            ("counting", 0, counted),
            ("counting", None, None),
            ("closed", 8, None),
            ("canceled", 8, None),
        )
        for status, quantity, refusal in cases:
            with self.subTest(status, quantity=quantity):
                item = stock_item(self.tenant)
                stock_audit(self.tenant, lines=[(item, quantity)], status=status)
                self.assert_unit_edit(item, refusal)

    def test_an_edit_to_a_taken_sku_is_refused(self) -> None:
        stock_item(self.tenant, campus=self.campus, sku="TAKEN")

        self.assert_refused(self.patch(self.item, sku="taken"), "sku")
        self.assertEqual(self.stored(self.item).sku, "P-1")

    def test_a_refused_edit_is_not_audited(self) -> None:
        self.patch(self.item, unit="box")

        with tenant_context(self.tenant.id):
            self.assertFalse(AuditLog.objects.filter(action="update").exists())


class StockItemCampusTests(StockItemTestCase):
    def test_a_campus_with_a_stock_item_cannot_be_deleted(self) -> None:
        for status in StockItemStatus.values:
            with self.subTest(status):
                item = stock_item(self.tenant, status=status)
                self.assert_campus_kept(item.campus, by="stock items")

        gone = stock_item(self.tenant, deleted_at=timezone.now())
        response = self.client.delete(f"{CAMPUSES_URL}/{gone.campus_id}")
        self.assertEqual(response.status_code, 204, response.content)


class StockItemListTests(StockItemTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW)

    def test_the_list_filters_and_searches(self) -> None:
        stationery, annex = asset_category(self.tenant), campus(self.tenant)
        stock_item(self.tenant, name="Above", quantity=6, reorder_level=5, sku="AB-1")
        stock_item(self.tenant, name="At level", quantity=5, reorder_level=5)
        stock_item(self.tenant, name="Below", quantity=4, reorder_level=5, campus=annex)
        stock_item(
            self.tenant,
            name="Old pens",
            quantity=1,
            asset_category=stationery,
            status=StockItemStatus.INACTIVE,
        )
        cases = (
            ({}, ["Above", "At level", "Below", "Old pens"]),
            ({"below_reorder": "true"}, ["At level", "Below"]),
            ({"below_reorder": "false"}, ["Above", "Old pens"]),
            ({"asset_category_id": str(stationery.pk)}, ["Old pens"]),
            ({"campus_id": str(annex.pk)}, ["Below"]),
            ({"status": "inactive"}, ["Old pens"]),
            ({"search": "PENS"}, ["Old pens"]),
            ({"search": "ab-1"}, ["Above"]),
        )
        for params, expected in cases:
            with self.subTest(params):
                self.assertEqual(self.names(self.client.get(STOCK_ITEMS_URL, params)), expected)

    def add_item(self) -> None:
        stock_item(self.tenant, quantity=3, asset_category=asset_category(self.tenant))

    def list_query_count(self, rows: int) -> int:
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(len(self.names(self.client.get(STOCK_ITEMS_URL))), rows)
        return len(queries)

    def test_list_query_count_is_constant(self) -> None:
        self.add_item()
        self.list_query_count(1)  # Fills the permission and feature caches.
        one = self.list_query_count(1)
        for _ in range(3):
            self.add_item()

        self.assertEqual(self.list_query_count(4), one)
