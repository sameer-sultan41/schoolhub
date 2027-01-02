"""`/stock-adjustments`: the request, the decision, the list and the notices."""

from __future__ import annotations

import uuid
from decimal import Decimal
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.inventory_assets.models import StockAdjustment, StockItemStatus
from apps.inventory_assets.stock_adjustments.services import NOBODY_CAN_APPROVE
from apps.inventory_assets.tests.base import STOCK_ADJUSTMENTS_URL, StockTestCase
from apps.inventory_assets.tests.factories import (
    UserFactory,
    authenticate,
    campus,
    disable_feature,
    grant,
    grant_default_role,
    stock_adjustment,
    stock_item,
)
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VIEW = "inventory.stock-adjustment.view"
REQUEST = "inventory.stock-movement.adjust"
DECIDE = "inventory.stock-adjustment.approve"
SERVICES = "apps.inventory_assets.stock_adjustments.services"


class AdjustmentPermissionTests(StockTestCase):
    def approve_a_new_one(self):
        return self.decide(stock_adjustment(self.tenant), "approve")

    def reject_a_new_one(self):
        return self.decide(stock_adjustment(self.tenant), "reject", decision_note="No")

    def test_each_action_needs_its_own_key(self) -> None:
        self.adjustment_approver()
        item = stock_item(self.tenant, quantity=10)
        row = stock_adjustment(self.tenant, stock_item=item)
        cases = {
            "list": (VIEW, lambda: self.client.get(STOCK_ADJUSTMENTS_URL), 200),
            "retrieve": (VIEW, lambda: self.client.get(f"{STOCK_ADJUSTMENTS_URL}/{row.pk}"), 200),
            "request": (REQUEST, lambda: self.request_adjustment(item, -1), 201),
            "approve": (DECIDE, self.approve_a_new_one, 200),
            "reject": (DECIDE, self.reject_a_new_one, 200),
        }
        for name, (key, send, expected) in cases.items():
            with self.subTest(name):
                caller = UserFactory(tenant=self.tenant)
                authenticate(self.client, caller)
                self.allow(*({VIEW, REQUEST, DECIDE} - {key}), user=caller)
                self.assertEqual(send().status_code, 403)
                self.allow(key, user=caller)
                self.assertEqual(send().status_code, expected)

    def test_default_roles(self) -> None:
        """A store keeper requests and cannot approve; an admin or owner is the other way."""
        self.adjustment_approver()
        item = stock_item(self.tenant, quantity=10)
        cases = (
            ("store_keeper", 200, 201, 403),
            ("school_admin", 200, 403, 200),
            ("school_owner", 200, 403, 200),
            ("teacher", 403, 403, 403),
        )
        for slug, read, request, decision in cases:
            with self.subTest(slug):
                caller = UserFactory(tenant=self.tenant)
                grant_default_role(caller, slug)
                authenticate(self.client, caller)
                self.assertEqual(self.client.get(STOCK_ADJUSTMENTS_URL).status_code, read)
                self.assertEqual(self.request_adjustment(item, -1).status_code, request)
                self.assertEqual(self.approve_a_new_one().status_code, decision)
                self.assertEqual(self.reject_a_new_one().status_code, decision)

    def test_the_module_switched_off_refuses(self) -> None:
        self.allow_everything()
        row = stock_adjustment(self.tenant)
        disable_feature(self.tenant, "module.inventory")

        self.assertEqual(self.client.get(STOCK_ADJUSTMENTS_URL).status_code, 403)
        self.assertEqual(self.decide(row, "approve").status_code, 403)

    def test_another_campus_is_not_found(self) -> None:
        here = stock_item(self.tenant, campus=self.campus, quantity=10)
        mine = stock_adjustment(self.tenant, stock_item=here)
        elsewhere = stock_adjustment(self.tenant)
        grant(self.user, VIEW, REQUEST, DECIDE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        listed = self.client.get(STOCK_ADJUSTMENTS_URL).json()["data"]
        self.assertEqual([row["id"] for row in listed], [str(mine.pk)])
        for name, send in {
            "retrieve": lambda row: self.client.get(f"{STOCK_ADJUSTMENTS_URL}/{row.pk}"),
            "reject": lambda row: self.decide(row, "reject", decision_note="No"),
            "approve": lambda row: self.decide(row, "approve"),
        }.items():
            with self.subTest(name):
                self.assertEqual(send(elsewhere).status_code, 404)
        self.assertEqual(self.stored_adjustment(elsewhere).status, "pending")
        self.assertEqual(self.decide(mine, "approve").status_code, 200)

    def test_the_action_key_must_reach_the_campus_too(self) -> None:
        row = stock_adjustment(self.tenant)
        self.allow(VIEW)
        grant(self.user, REQUEST, DECIDE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        self.assertEqual(self.client.get(f"{STOCK_ADJUSTMENTS_URL}/{row.pk}").status_code, 200)
        self.assertEqual(self.decide(row, "approve").status_code, 404)
        refused = self.request_adjustment(row.stock_item, -1)
        self.assert_says(refused, stock_item_id="Choose an existing stock item.")


class AdjustmentTestCase(StockTestCase):
    """The user may do everything; `stock_adjustment` rows were requested by someone else."""

    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, REQUEST, DECIDE)
        self.item = stock_item(
            self.tenant, campus=self.campus, name="Pens", unit="box", quantity=10, unit_cost=5
        )

    def assert_still_pending(self, row: StockAdjustment) -> None:
        stored = self.stored_adjustment(row)
        self.assertEqual((stored.status, stored.movement_id), ("pending", None))
        self.assertEqual(stored.decided_by, None)

    def assert_nothing_posted(self) -> None:
        self.assertEqual(self.holding(self.item), (10, 5))
        self.assertEqual(len(self.movements_of(self.item)), 1)

    def adjustments(self) -> list[StockAdjustment]:
        with tenant_context(self.tenant.id):
            return list(StockAdjustment.objects.all())


class RequestTests(AdjustmentTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.adjustment_approver()

    def test_a_request_is_recorded_and_moves_nothing(self) -> None:
        response = self.request_adjustment(self.item, "-2.5", kind="write_off", reason="Dried out")

        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()["data"]
        expected = {
            "stock_item_id": str(self.item.pk),
            "stock_item_name": "Pens",
            "unit": "box",
            "campus_id": str(self.campus.pk),
            "current_quantity": "10.00",
            "kind": "write_off",
            "quantity_delta": "-2.50",
            "reason": "Dried out",
            "status": "pending",
            "requested_by": str(self.user.pk),
            "decided_by": None,
            "decided_at": None,
            "decision_note": "",
            "movement_id": None,
        }
        self.assertEqual({field: data[field] for field in expected}, expected)
        (row,) = self.adjustments()
        self.assertEqual(data["id"], str(row.pk))
        self.assertEqual(self.audit_entry("create", row).after["quantity_delta"], "-2.50")
        self.assert_nothing_posted()

    def test_reason_is_required(self) -> None:
        missing = {
            "stock_item_id": str(self.item.pk),
            "kind": "adjustment",
            "quantity_delta": "-1",
        }
        for body in (missing, missing | {"reason": ""}, missing | {"reason": "  "}):
            with self.subTest(body.get("reason")):
                response = self.client.post(STOCK_ADJUSTMENTS_URL, body, format="json")
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {"reason"})
        self.assertEqual(self.adjustments(), [])

    def test_write_off_must_reduce_stock(self) -> None:
        refused = self.request_adjustment(self.item, 2, kind="write_off")
        self.assert_refused(refused, "quantity_delta")
        self.assertEqual(self.adjustments(), [])

        self.assertEqual(self.request_adjustment(self.item, 2).status_code, 201)
        accepted = self.request_adjustment(self.item, -2, kind="write_off")
        self.assertEqual(accepted.status_code, 201, accepted.content)

    def test_a_change_of_zero_is_refused(self) -> None:
        self.assert_refused(self.request_adjustment(self.item, 0), "quantity_delta")
        self.assertEqual(self.adjustments(), [])

    def test_an_unknown_and_a_deleted_item_get_one_answer(self) -> None:
        deleted = stock_item(self.tenant, deleted_at=timezone.now())
        for name, item_id in (("unknown", uuid.uuid4()), ("deleted", deleted.pk)):
            with self.subTest(name):
                response = self.request_adjustment(self.item, -1, stock_item_id=str(item_id))
                self.assert_refused(response, "stock_item_id")
                self.assertIn("Choose an existing stock item.", response.content.decode())

    def test_an_inactive_item_takes_several_requests_above_its_balance(self) -> None:
        inactive = stock_item(self.tenant, quantity=1, status=StockItemStatus.INACTIVE)
        for _ in range(2):
            response = self.request_adjustment(inactive, -5)
            self.assertEqual(response.status_code, 201, response.content)


class SoleApproverTests(AdjustmentTestCase):
    """The requester may approve adjustments, but never their own."""

    def test_a_request_nobody_else_can_approve_is_refused(self) -> None:
        for kind in ("adjustment", "write_off"):
            with self.subTest(kind):
                refused = self.request_adjustment(self.item, -1, kind=kind)
                self.assert_says(refused, decided_by=NOBODY_CAN_APPROVE)
        self.assertEqual(self.adjustments(), [])

        self.adjustment_approver()
        self.assertEqual(self.request_adjustment(self.item, -1).status_code, 201)

    def test_an_approver_of_another_campus_does_not_count(self) -> None:
        approver = UserFactory(tenant=self.tenant)
        elsewhere = campus(self.tenant)
        grant(approver, DECIDE, scope=RecordScope.CAMPUS, scope_ref=elsewhere.pk)

        refused = self.request_adjustment(self.item, -1)

        self.assert_says(refused, decided_by=NOBODY_CAN_APPROVE)
        there = stock_item(self.tenant, campus=elsewhere, quantity=10)
        self.assertEqual(self.request_adjustment(there, -1).status_code, 201)


class DecisionTests(AdjustmentTestCase):
    def test_requester_cannot_approve(self) -> None:
        row = stock_adjustment(self.tenant, stock_item=self.item, requested_by=self.user.pk)

        self.assert_refused(self.decide(row, "approve"), "decided_by")
        self.assert_refused(self.decide(row, "reject", decision_note="No"), "decided_by")

        self.assert_still_pending(row)
        self.assert_nothing_posted()

    def test_approval_posts_one_movement_and_second_approval_is_refused(self) -> None:
        row = stock_adjustment(self.tenant, stock_item=self.item, reason="Damp")

        response = self.decide(row, "approve")

        self.assertEqual(response.status_code, 200, response.content)
        _, movement = self.movements_of(self.item)
        self.assertEqual(
            (movement.movement_type, movement.quantity, movement.quantity_delta),
            ("adjustment", 3, -3),
        )
        self.assertEqual((movement.reason, movement.reference), ("Damp", str(row.pk)))
        self.assertEqual(movement.created_by, self.user.pk)
        self.assertEqual(self.holding(self.item), (7, 5))
        data = response.json()["data"]
        self.assertEqual((data["status"], data["current_quantity"]), ("approved", "7.00"))
        self.assertEqual(data["movement_id"], str(movement.pk))
        stored = self.stored_adjustment(row)
        self.assertEqual((stored.status, stored.movement_id), ("approved", movement.pk))
        self.assertEqual(stored.decided_by, self.user.pk)
        self.assertIsNotNone(stored.decided_at)
        entry = self.audit_entry("approve", row)
        self.assertEqual(entry.before["status"], "pending")
        self.assertNotIn("current_quantity", entry.before)
        self.assertEqual(entry.after["current_quantity"], "7.00")
        self.assertEqual(entry.after["movement_id"], str(movement.pk))

        self.assert_refused(self.decide(row, "approve"), "status")
        self.assert_refused(self.decide(row, "reject", decision_note="No"), "status")
        self.assertEqual(len(self.movements_of(self.item)), 2)
        self.assertEqual(self.stored_adjustment(row).status, "approved")

    def test_the_movement_follows_the_kind_and_the_sign(self) -> None:
        cases = (("adjustment", 4, 14), ("write_off", -4, 10), ("adjustment", -1, 9))
        for kind, delta, balance in cases:
            with self.subTest(kind=kind, delta=delta):
                row = stock_adjustment(
                    self.tenant, stock_item=self.item, kind=kind, quantity_delta=Decimal(delta)
                )
                response = self.decide(row, "approve")
                self.assertEqual(response.status_code, 200, response.content)
                movement = self.movements_of(self.item)[-1]
                self.assertEqual(
                    (movement.movement_type, movement.quantity_delta, movement.balance_after),
                    (kind, delta, balance),
                )

    def test_approval_fails_cleanly_when_stock_fell_below_the_write_off(self) -> None:
        row = stock_adjustment(
            self.tenant, stock_item=self.item, kind="write_off", quantity_delta=Decimal(-8)
        )
        self.post(self.item, "issue_out", 5)

        self.assert_refused(self.decide(row, "approve"), "quantity")

        self.assert_still_pending(row)
        self.assertEqual(self.holding(self.item), (5, 5))
        self.assertEqual(len(self.movements_of(self.item)), 2)

        # Once the stock is back, the same request can be approved.
        self.post(self.item, "return_in", 5)
        self.assertEqual(self.decide(row, "approve").status_code, 200)

    def test_reject_needs_a_note_and_moves_nothing(self) -> None:
        row = stock_adjustment(self.tenant, stock_item=self.item)
        for body in ({}, {"decision_note": " "}):
            with self.subTest(body):
                response = self.decide(row, "reject", **body)
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {"decision_note"})
        self.assert_still_pending(row)

        response = self.decide(row, "reject", decision_note="Found them")

        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual((data["status"], data["decision_note"]), ("rejected", "Found them"))
        self.assertIsNone(data["movement_id"])
        stored = self.stored_adjustment(row)
        self.assertEqual((stored.status, stored.decided_by), ("rejected", self.user.pk))
        self.assertEqual(stored.decision_note, "Found them")
        self.assertEqual(self.audit_entry("reject", row).after["status"], "rejected")
        self.assert_nothing_posted()
        self.assert_refused(self.decide(row, "approve"), "status")

    def test_a_request_has_no_edit_or_delete(self) -> None:
        row = stock_adjustment(self.tenant, stock_item=self.item)
        url = f"{STOCK_ADJUSTMENTS_URL}/{row.pk}"
        for method in ("put", "patch", "delete"):
            with self.subTest(method):
                self.assertEqual(getattr(self.client, method)(url).status_code, 405)


class AdjustmentListTests(AdjustmentTestCase):
    def ids(self, **params) -> list[str]:
        response = self.client.get(STOCK_ADJUSTMENTS_URL, params)
        self.assertEqual(response.status_code, 200, response.content)
        return [row["id"] for row in response.json()["data"]]

    def test_the_list_filters_and_puts_the_newest_first(self) -> None:
        pens = stock_adjustment(self.tenant, stock_item=self.item)
        chalk = stock_adjustment(
            self.tenant,
            stock_item=stock_item(self.tenant, name="Chalk", quantity=10),
            kind="write_off",
        )
        self.assertEqual(self.decide(pens, "approve").status_code, 200)

        both = [str(chalk.pk), str(pens.pk)]
        self.assertEqual(self.ids(), both)
        self.assertEqual(self.ids(ordering="created_at"), both[::-1])
        cases = (
            ({"status": "approved"}, pens),
            ({"status": "pending"}, chalk),
            ({"kind": "write_off"}, chalk),
            ({"stock_item_id": str(self.item.pk)}, pens),
            ({"campus_id": str(self.campus.pk)}, pens),
            ({"search": "chalk"}, chalk),
        )
        for params, expected in cases:
            with self.subTest(params):
                self.assertEqual(self.ids(**params), [str(expected.pk)])

    def list_query_count(self, rows: int) -> int:
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(len(self.ids()), rows)
        return len(queries)

    def test_list_query_count_is_constant(self) -> None:
        stock_adjustment(self.tenant)
        self.list_query_count(1)  # Fills the permission and feature caches.
        one = self.list_query_count(1)
        for _ in range(3):
            stock_adjustment(self.tenant)

        self.assertEqual(self.list_query_count(4), one)


class AdjustmentNoticeTests(AdjustmentTestCase):
    def notices(self, event: str) -> list[Notification]:
        key = f"inventory.stock-adjustment-{event}"
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key=key))

    def test_a_request_tells_the_approvers_of_the_campus_but_not_the_requester(self) -> None:
        here, elsewhere, keyless = UserFactory.create_batch(3, tenant=self.tenant)
        grant(here, DECIDE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        grant(elsewhere, DECIDE, scope=RecordScope.CAMPUS, scope_ref=campus(self.tenant).pk)
        grant(keyless, VIEW, REQUEST)

        response = self.request_adjustment(self.item, "-2.5")

        self.assertEqual(response.status_code, 201, response.content)
        (notice,) = self.notices("request")
        self.assertEqual((notice.user_id, notice.category), (here.pk, "inventory"))
        self.assertEqual(str(notice.source_id), response.json()["data"]["id"])
        self.assertIn("Pens", notice.body)
        self.assertIn("-2.50 box", notice.body)

    def test_a_decision_tells_the_requester(self) -> None:
        cases = (("approve", {}, "approved"), ("reject", {"decision_note": "No"}, "rejected"))
        for action, body, outcome in cases:
            with self.subTest(action):
                requester = UserFactory(tenant=self.tenant)
                row = stock_adjustment(self.tenant, stock_item=self.item, requested_by=requester.pk)
                response = self.decide(row, action, **body)
                self.assertEqual(response.status_code, 200, response.content)
                (notice,) = [n for n in self.notices("decision") if n.source_id == row.pk]
                self.assertEqual(notice.user_id, requester.pk)
                self.assertIn(outcome, notice.body)

    def test_notices_name_no_person(self) -> None:
        self.user.first_name = "Sana"
        with tenant_context(self.tenant.id):
            self.user.save(update_fields=["first_name"])
        other = UserFactory(tenant=self.tenant)
        grant(other, DECIDE)
        self.assertEqual(self.request_adjustment(self.item, -1).status_code, 201)
        row = stock_adjustment(self.tenant, stock_item=self.item, requested_by=other.pk)
        self.assertEqual(self.decide(row, "approve").status_code, 200)

        for event in ("request", "decision"):
            with self.subTest(event):
                (notice,) = self.notices(event)
                self.assertNotIn("Sana", notice.title + notice.body)

    def test_a_failed_notice_undoes_nothing(self) -> None:
        def fail_in_the_database(*args, **kwargs) -> None:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1/0")  # Breaks the transaction, unlike a plain exception.

        grant(UserFactory(tenant=self.tenant), DECIDE)
        row = stock_adjustment(self.tenant, stock_item=self.item)
        with mock.patch(f"{SERVICES}.notify", side_effect=fail_in_the_database) as notify:
            requested = self.request_adjustment(self.item, -1)
            approved = self.decide(row, "approve")

        self.assertEqual(notify.call_count, 2)
        self.assertEqual((requested.status_code, approved.status_code), (201, 200))
        self.assertEqual(len(self.adjustments()), 2)
        self.assertEqual(self.stored_adjustment(row).status, "approved")
        self.assertEqual(self.holding(self.item), (7, 5))
