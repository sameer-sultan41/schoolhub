"""`POST /stock-items/{id}:correct-opening-cost`: a wrong opening cost, until other stock moves."""

from __future__ import annotations

from decimal import Decimal

from apps.inventory_assets.models import StockItem
from apps.inventory_assets.stock_items.services import NO_OPENING_STOCK, STOCK_HAS_MOVED
from apps.inventory_assets.tests.base import STOCK_ITEMS_URL, StockTestCase
from apps.inventory_assets.tests.factories import campus, disable_feature, grant, stock_item
from core.audit.models import AuditLog
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VIEW = "inventory.stock-item.view"
UPDATE = "inventory.stock-item.update"


class OpeningCostTestCase(StockTestCase):
    def opened(self, **fields) -> StockItem:
        """An item registered at 40 a piece instead of 4."""
        values = {"campus": self.campus, "quantity": "7.50", "unit_cost": "40.00"}
        return stock_item(self.tenant, **(values | fields))

    def correct(self, item: StockItem, unit_cost="4.00"):
        url = f"{STOCK_ITEMS_URL}/{item.pk}:correct-opening-cost"
        return self.client.post(url, {"unit_cost": unit_cost}, format="json")


class CorrectOpeningCostTests(OpeningCostTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, UPDATE)

    def test_the_stock_is_valued_at_the_right_cost(self) -> None:
        # 4.35 over 7.50 pieces: an average worked out from totals would not come back exact.
        for cost in ("4.35", "0.00"):
            with self.subTest(cost):
                item = self.opened()

                response = self.correct(item, cost)

                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(response.json()["data"]["unit_cost"], cost)
                self.assertEqual(self.holding(item), (Decimal("7.50"), Decimal(cost)))

    def test_the_ledger_keeps_the_mistake_and_shows_the_correction(self) -> None:
        item = self.opened()

        self.correct(item)

        rows = [
            (row.quantity_delta, row.unit_cost, row.balance_after, row.average_cost_after)
            for row in self.movements_of(item)
        ]
        opening, wrong, right = Decimal("7.50"), Decimal("40.00"), Decimal("4.00")
        self.assertEqual(rows[0], (opening, wrong, opening, wrong))
        self.assertEqual(rows[1][:3], (-opening, wrong, 0))
        self.assertEqual(rows[2], (opening, right, opening, right))
        self.assertEqual(len(rows), 3)

    def test_the_item_and_both_movements_are_audited(self) -> None:
        item = self.opened()

        self.correct(item)

        entry = self.audit_entry("correct_opening_cost", item)
        self.assertEqual((entry.before["unit_cost"], entry.after["unit_cost"]), ("40.00", "4.00"))
        _, taken_out, put_back = self.movements_of(item)
        for movement, delta in ((taken_out, "-7.50"), (put_back, "7.50")):
            after = self.audit_entry("create", movement).after
            self.assertEqual((after["quantity_delta"], after["is_opening"]), (delta, True))

    def test_a_correction_can_itself_be_corrected(self) -> None:
        item = self.opened()

        self.assertEqual(self.correct(item, "5.00").status_code, 200)
        self.assertEqual(self.correct(item, "4.00").status_code, 200)

        self.assertEqual(self.holding(item), (Decimal("7.50"), Decimal("4.00")))
        self.assertEqual(len(self.movements_of(item)), 5)

    def test_an_opening_balance_without_a_cost_can_be_given_one(self) -> None:
        item = self.opened(unit_cost=None)

        self.assertEqual(self.correct(item).status_code, 200)

        self.assertEqual(self.holding(item), (Decimal("7.50"), Decimal("4.00")))

    def test_any_other_movement_closes_the_correction(self) -> None:
        moves = {
            "issue": ("issue_out", {}),
            # Its reason reads as an opening balance; only the marker counts.
            "adjustment": ("adjustment", {"increase": True, "reason": "Opening balance"}),
        }
        for name, (movement_type, fields) in moves.items():
            with self.subTest(name):
                item = self.opened()
                self.post(item, movement_type, 1, **fields)
                held = self.holding(item)

                self.assert_says(self.correct(item), unit_cost=STOCK_HAS_MOVED)

                self.assertEqual(self.holding(item), held)
                self.assertEqual(len(self.movements_of(item)), 2)

    def test_an_item_without_opening_stock_is_refused(self) -> None:
        item = self.opened(quantity=None)

        self.assert_says(self.correct(item), unit_cost=NO_OPENING_STOCK)

        self.assertEqual(self.movements_of(item), [])

    def test_the_same_request_twice_corrects_once(self) -> None:
        item = self.opened()
        self.assertEqual(self.correct(item).status_code, 200)

        repeated = self.correct(item)

        self.assert_says(repeated, unit_cost="The opening cost is already 4.00.")
        self.assertEqual(len(self.movements_of(item)), 3)
        with tenant_context(self.tenant.id):
            self.assertEqual(AuditLog.objects.filter(action="correct_opening_cost").count(), 1)

    def test_a_cost_that_is_missing_or_malformed_is_refused(self) -> None:
        item = self.opened()

        for cost in ("", None, "-1", "4.005", "cheap"):
            with self.subTest(cost=cost):
                response = self.correct(item, cost)
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {"unit_cost"})
        self.assertEqual(len(self.movements_of(item)), 1)

    def test_no_reorder_notice_is_sent(self) -> None:
        # Who the notice goes to, or none would be sent whatever the code did.
        self.allow("inventory.stock-movement.view")
        # The pair passes through a balance of zero, which is below the level.
        item = self.opened(reorder_level=Decimal(5))

        self.assertEqual(self.correct(item).status_code, 200)
        self.assertEqual(self.reorder_notices(), 0)

        # The same item, taken low by an issue, does tell this user.
        self.post(item, "issue_out", 3)
        self.assertEqual(self.reorder_notices(), 1)

    def reorder_notices(self) -> int:
        with tenant_context(self.tenant.id):
            return Notification.objects.filter(event_key="inventory.stock-reorder-alert").count()


class CorrectOpeningCostAccessTests(OpeningCostTestCase):
    def test_the_edit_key_is_required(self) -> None:
        item = self.opened()
        self.allow(VIEW, "inventory.stock-item.create", "inventory.stock-movement.create")
        self.assertEqual(self.correct(item).status_code, 403)

        self.allow(UPDATE)
        self.assertEqual(self.correct(item).status_code, 200)

    def test_an_item_of_a_campus_out_of_scope_is_404(self) -> None:
        grant(self.user, VIEW, UPDATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        away = self.opened(campus=campus(self.tenant))

        self.assertEqual(self.correct(away).status_code, 404)
        self.assertEqual(self.correct(self.opened()).status_code, 200)
        self.assertEqual(len(self.movements_of(away)), 1)

    def test_the_module_must_be_on(self) -> None:
        self.allow(VIEW, UPDATE)
        disable_feature(self.tenant, "module.inventory")

        self.assertEqual(self.correct(self.opened()).status_code, 403)
