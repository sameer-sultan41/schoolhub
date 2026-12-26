"""Issues that meet an uncommitted issue on another connection (L30)."""

from __future__ import annotations

import uuid
from decimal import Decimal

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.inventory_assets.models import StockMovement, StockRequest
from apps.inventory_assets.stock_movements.services import post_movement
from apps.inventory_assets.stock_requests.services import (
    Line,
    issue_request,
    lock_request_to_issue,
)
from apps.inventory_assets.tests.base import STOCK_REQUESTS_URL
from apps.inventory_assets.tests.concurrency import InventoryConcurrencyTestCase
from apps.inventory_assets.tests.factories import campus, staff_member, stock_item, stock_request
from core.tenancy.context import tenant_atomic


class IssueRaceTests(InventoryConcurrencyTestCase):
    """The user requested 4 of the 10 pens in store and may issue them too."""

    keys = (
        "inventory.stock-request.view",
        "inventory.stock-request.create",
        "inventory.stock-request.fulfil",
    )

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            place = campus(self.tenant)
            staff = staff_member(self.tenant, campus=place, user_id=self.user.pk)
            self.pens = stock_item(self.tenant, campus=place, quantity=10)
            self.chalk = stock_item(self.tenant, campus=place, quantity=10)
            self.row = stock_request(
                self.tenant,
                campus=place,
                requested_by_staff=staff,
                lines=[(self.pens, 4), (self.chalk, 2)],
            )
        self.url = f"{STOCK_REQUESTS_URL}/{self.row.pk}"

    def issue(self, *lines: Line, key: str) -> list[StockMovement]:
        """On this connection, in the caller's open transaction."""
        row = lock_request_to_issue(StockRequest.objects.all(), self.row.pk)
        return issue_request(
            row, lines=lines, seen=row.updated_at, actor_id=uuid.uuid4(), request_key=key
        )

    def pens_line(self, quantity: int) -> Line:
        return Line(self.pens.pk, Decimal(quantity))

    def issue_during(self, change, quantity: int, *, key: str):
        # The version from before ``change``, which is what the waiting user saw.
        body = {
            "updated_at": self.row.updated_at.isoformat(),
            "items": [{"item_id": str(self.pens.pk), "quantity": str(quantity)}],
        }
        return self.post_during(change, f"{self.url}:issue", body, HTTP_IDEMPOTENCY_KEY=key)

    def assert_pens_issued(self, quantity: int) -> None:
        """Once, on the request's line and in the ledger alike."""
        with tenant_atomic(self.tenant.id):
            line = self.row.items.get(stock_item=self.pens)
            self.assertEqual(line.issued_quantity, quantity)
            posted = StockMovement.objects.filter(reference=str(self.row.pk))
            self.assertEqual([movement.quantity for movement in posted], [quantity])

    def test_same_issue_key_on_two_connections_issues_once(self) -> None:
        response = self.issue_during(
            lambda: self.issue(self.pens_line(2), key="twice"), 2, key="twice"
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"]["status"], "partially_issued")
        self.assert_pens_issued(2)

    def test_a_key_that_a_waiting_return_holds_is_refused(self) -> None:
        def return_pens() -> None:
            post_movement(
                item_id=self.pens.pk,
                movement_type="return_in",
                quantity=Decimal(1),
                actor_id=uuid.uuid4(),
                request_key="shared",
            )

        response = self.issue_during(return_pens, 2, key="shared")

        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(response.json()["error"]["code"], "idempotency_key_reused")
        with tenant_atomic(self.tenant.id):
            self.assertEqual(self.row.items.get(stock_item=self.pens).issued_quantity, 0)
            posted = StockMovement.objects.filter(request_key="shared")
            self.assertEqual([movement.movement_type for movement in posted], ["return_in"])

    def test_two_keys_at_once_that_fit_together_issue_once(self) -> None:
        response = self.issue_during(
            lambda: self.issue(self.pens_line(2), key="first"), 2, key="second"
        )

        self.assertEqual(response.status_code, 409, response.content)
        self.assert_pens_issued(2)

    def test_a_cancel_that_waited_for_an_issue_is_refused(self) -> None:
        response = self.post_during(
            lambda: self.issue(self.pens_line(3), key="first"), f"{self.url}:cancel", {}
        )

        self.assert_says(response, "status", "Items of this request were already issued.")
        self.assert_pens_issued(3)

    def test_an_issue_locks_the_staff_row_then_the_request_then_items_by_id(self) -> None:
        by_id = sorted([self.pens.pk, self.chalk.pk])
        for number, item_ids in enumerate((by_id, by_id[::-1])):
            with self.subTest(number=number), tenant_atomic(self.tenant.id):
                lines = [Line(item_id, Decimal(1)) for item_id in item_ids]
                with CaptureQueriesContext(connection) as queries:
                    movements = self.issue(*lines, key=f"order-{number}")

                locks = [q["sql"] for q in queries if "FOR NO KEY UPDATE" in q["sql"]]
                tables = [sql.split(" FROM ")[1].split()[0] for sql in locks]
                self.assertEqual(tables[:2], ['"staff"', '"stock_requests"'])
                # All items at once in id order, then per line the staff row and its item again.
                per_line = ['"staff"', '"stock_items"']
                self.assertEqual(tables[2:], ['"stock_items"', *per_line, *per_line])
                self.assertIn('ORDER BY "stock_items"."id"', locks[2])
                self.assertEqual([row.stock_item_id for row in movements], by_id)
