"""`/stock-movements`: issue, return, the list, and the reorder notice."""

from __future__ import annotations

import datetime
from decimal import Decimal
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.inventory_assets.models import StockItem, StockMovement
from apps.inventory_assets.tests.base import STOCK_MOVEMENTS_URL, STOCK_TRANSFER_URL, StockTestCase
from apps.inventory_assets.tests.factories import (
    UserFactory,
    authenticate,
    campus,
    disable_feature,
    grant,
    grant_default_role,
    purchase_order,
    staff_member,
    stock_item,
)
from apps.staff_management.models import EmploymentStatus
from core.audit.models import AuditLog
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VIEW = "inventory.stock-movement.view"
CREATE = "inventory.stock-movement.create"
SERVICES = "apps.inventory_assets.stock_movements.services"


class MovementPermissionTests(StockTestCase):
    def test_each_action_needs_its_own_key(self) -> None:
        item = stock_item(self.tenant, sku="PEN", quantity=10)
        annex = stock_item(self.tenant, sku="PEN")
        cases = (
            (VIEW, lambda: self.client.get(STOCK_MOVEMENTS_URL), 200),
            (CREATE, lambda: self.move(item, "issue_out", 1), 201),
            (CREATE, lambda: self.transfer(item, annex, 1), 201),
        )
        for number, (key, send, expected) in enumerate(cases):
            with self.subTest(number):
                caller = UserFactory(tenant=self.tenant)
                authenticate(self.client, caller)
                self.allow(*({VIEW, CREATE} - {key}), user=caller)
                self.assertEqual(send().status_code, 403)
                self.allow(key, user=caller)
                self.assertEqual(send().status_code, expected)

    def test_default_roles(self) -> None:
        item = stock_item(self.tenant, quantity=10)
        cases = (("store_keeper", 200, 201), ("school_admin", 200, 403), ("teacher", 403, 403))
        for slug, read, write in cases:
            with self.subTest(slug):
                caller = UserFactory(tenant=self.tenant)
                grant_default_role(caller, slug)
                authenticate(self.client, caller)
                self.assertEqual(self.client.get(STOCK_MOVEMENTS_URL).status_code, read)
                self.assertEqual(self.move(item, "issue_out", 1).status_code, write)

    def test_the_module_switched_off_refuses(self) -> None:
        self.allow_everything()
        item = stock_item(self.tenant, quantity=10)
        disable_feature(self.tenant, "module.inventory")

        self.assertEqual(self.client.get(STOCK_MOVEMENTS_URL).status_code, 403)
        self.assertEqual(self.move(item, "issue_out", 1).status_code, 403)

    def test_a_campus_role_sees_and_moves_only_its_own_stock(self) -> None:
        here = stock_item(self.tenant, campus=self.campus, quantity=10)
        elsewhere = stock_item(self.tenant, quantity=10)
        grant(self.user, VIEW, CREATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        listed = self.client.get(STOCK_MOVEMENTS_URL).json()["data"]
        self.assertEqual([row["stock_item_id"] for row in listed], [str(here.pk)])
        self.assert_refused(self.move(elsewhere, "issue_out", 1), "stock_item_id")
        self.assertEqual(self.move(here, "issue_out", 1).status_code, 201)
        self.assertEqual(self.stored(elsewhere).current_quantity, 10)


class PostMovementTests(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, CREATE)
        self.item = stock_item(self.tenant, name="Pens", quantity=10, unit_cost=5)

    def assert_nothing_posted(self) -> None:
        self.assertEqual(self.holding(self.item), (10, 5))
        self.assertEqual(len(self.movements_of(self.item)), 1)

    def test_an_issue_is_recorded_and_audited(self) -> None:
        teacher = staff_member(self.tenant, first_name="Sana", last_name="Khan")

        response = self.move(
            self.item, "issue_out", "4", issued_to_staff_id=str(teacher.pk), reference="REQ-1"
        )

        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()["data"]
        expected = {
            "stock_item_id": str(self.item.pk),
            "stock_item_name": "Pens",
            "campus_id": str(self.item.campus_id),
            "quantity": "4.00",
            "quantity_delta": "-4.00",
            "unit_cost": "5.00",
            "average_cost_after": "5.00",
            "balance_after": "6.00",
            "issued_to_staff_id": str(teacher.pk),
            "issued_to_staff_name": "Sana Khan",
            "reference": "REQ-1",
            "is_opening": False,
            "created_by": str(self.user.pk),
        }
        self.assertEqual({field: data[field] for field in expected}, expected)
        self.assertEqual(self.stored(self.item).current_quantity, 6)
        _, movement = self.movements_of(self.item)
        self.assertEqual(self.audit_entry("create", movement).after["balance_after"], "6.00")

    def test_a_return_adds_the_stock_back(self) -> None:
        leaver = staff_member(self.tenant, employment_status=EmploymentStatus.RESIGNED)

        response = self.move(self.item, "return_in", 2, issued_to_staff_id=str(leaver.pk))

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(self.holding(self.item), (12, 5))

    def test_issue_beyond_balance_is_refused_and_writes_nothing(self) -> None:
        self.assert_refused(self.move(self.item, "issue_out", "10.01"), "quantity")
        self.assert_nothing_posted()
        with tenant_context(self.tenant.id):
            self.assertFalse(AuditLog.objects.filter(action="create").exists())

        self.assertEqual(self.move(self.item, "issue_out", "10").status_code, 201)
        self.assertEqual(self.stored(self.item).current_quantity, 0)

    def test_post_refuses_adjustment_write_off_and_purchase_types(self) -> None:
        for kind in ("adjustment", "write_off", "purchase_in", "transfer_in", "transfer_out"):
            with self.subTest(kind):
                response = self.move(self.item, kind, 1)
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {"movement_type"})
        self.assert_nothing_posted()

    def test_a_quantity_of_zero_or_less_is_refused(self) -> None:
        for quantity in ("0", "-1", "0.001"):
            with self.subTest(quantity):
                response = self.move(self.item, "issue_out", quantity)
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {"quantity"})
        self.assert_nothing_posted()

    def test_a_staff_member_who_left_is_refused_an_issue(self) -> None:
        leaver = staff_member(self.tenant, employment_status=EmploymentStatus.RESIGNED)

        response = self.move(self.item, "issue_out", 1, issued_to_staff_id=str(leaver.pk))

        self.assert_refused(response, "issued_to_staff_id")
        self.assert_nothing_posted()

    def test_the_ledger_has_no_edit_or_delete(self) -> None:
        self.allow_everything()
        (movement,) = self.movements_of(self.item)
        for url in (STOCK_MOVEMENTS_URL, f"{STOCK_MOVEMENTS_URL}/{movement.pk}"):
            for method in (self.client.patch, self.client.put, self.client.delete):
                self.assertIn(method(url).status_code, (404, 405))


class IdempotencyKeyTests(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, CREATE)
        self.item = stock_item(self.tenant, quantity=10)

    def test_retry_with_the_same_key_writes_one_movement(self) -> None:
        first = self.move(self.item, "issue_out", 4, key="retry-1")
        second = self.move(self.item, "issue_out", 4, key="retry-1")

        self.assertEqual((first.status_code, second.status_code), (201, 201), second.content)
        self.assertEqual(first.json()["data"], second.json()["data"])
        self.assertEqual(self.stored(self.item).current_quantity, 6)
        _, movement = self.movements_of(self.item)
        self.audit_entry("create", movement)  # Raises if the retry was audited too.

    def test_the_key_with_another_body_is_refused(self) -> None:
        teacher = str(staff_member(self.tenant).pk)
        self.move(self.item, "issue_out", 4, key="retry-1")

        cases = ((5, {}), (4, {"reference": "Other"}), (4, {"issued_to_staff_id": teacher}))
        for quantity, body in cases:
            with self.subTest(quantity=quantity, **body):
                self.assert_key_reused(
                    self.move(self.item, "issue_out", quantity, key="retry-1", **body)
                )
        self.assertEqual(self.stored(self.item).current_quantity, 6)

    def test_a_key_held_by_any_other_movement_is_refused(self) -> None:
        other = stock_item(self.tenant, quantity=10)
        first = self.move(self.item, "issue_out", 4, key="retry-1")

        self.assert_key_reused(self.move(other, "issue_out", 4, key="retry-1"))
        self.assert_key_reused(self.move(self.item, "return_in", 4, key="retry-1"))

        self.assertEqual(len(self.movements_of(other)), 1)
        self.assertEqual(len(self.movements_of(self.item)), 2)
        # The retry it was sent for is still answered, and a new key still posts.
        retry = self.move(self.item, "issue_out", 4, key="retry-1")
        self.assertEqual(retry.json()["data"], first.json()["data"])
        self.assertEqual(self.move(other, "issue_out", 4, key="retry-2").status_code, 201)

    def test_a_key_held_by_a_transfer_is_refused(self) -> None:
        annex = stock_item(self.tenant, sku="PEN-1")
        source = stock_item(self.tenant, sku="PEN-1", quantity=10)
        moved = self.transfer(source, annex, 4, key="retry-1")
        self.assertEqual(moved.status_code, 201, moved.content)

        for item in (self.item, source, annex):
            with self.subTest(item=item.pk):
                self.assert_key_reused(self.move(item, "issue_out", 4, key="retry-1"))

        balances = [self.stored(item).current_quantity for item in (self.item, source, annex)]
        self.assertEqual(balances, [10, 6, 4])

    def test_both_routes_need_a_key_of_at_most_64_characters(self) -> None:
        for url in (STOCK_MOVEMENTS_URL, STOCK_TRANSFER_URL):
            for headers in ({}, {"HTTP_IDEMPOTENCY_KEY": " "}, {"HTTP_IDEMPOTENCY_KEY": "k" * 65}):
                with self.subTest(url, headers=headers):
                    response = self.client.post(url, {}, format="json", **headers)
                    self.assertEqual(response.status_code, 400, response.content)
                    self.assertEqual(self.field_errors(response), {"idempotency_key"})

        self.assertEqual(self.move(self.item, "issue_out", 1, key="k" * 64).status_code, 201)


class MovementListTests(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW)

    def balances(self, **params) -> list[str]:
        response = self.client.get(STOCK_MOVEMENTS_URL, params)
        self.assertEqual(response.status_code, 200, response.content)
        return [row["balance_after"] for row in response.json()["data"]]

    def test_the_newest_movement_comes_first(self) -> None:
        item = stock_item(self.tenant, quantity=10)
        self.post(item, "issue_out", 1)
        self.post(item, "issue_out", 1)

        self.assertEqual(self.balances(), ["8.00", "9.00", "10.00"])

    def test_a_purchase_shows_its_order_line(self) -> None:
        item = stock_item(self.tenant)
        order = purchase_order(self.tenant, lines=[{"stock_item": item}])
        with tenant_context(self.tenant.id):
            line = order.lines.get()
        self.post(item, "purchase_in", 1, unit_price="5", purchase_order_item_id=line.pk)

        (shown,) = self.client.get(STOCK_MOVEMENTS_URL).json()["data"]

        self.assertEqual(shown["purchase_order_item_id"], str(line.pk))

    def test_the_list_filters_and_searches(self) -> None:
        pens = stock_item(self.tenant, name="Pens", sku="PN-1", quantity=10, campus=self.campus)
        paper = stock_item(self.tenant, name="Paper", quantity=20, campus=campus(self.tenant))
        self.post(paper, "issue_out", 5, reference="REQ-9")
        cases = (
            ({"stock_item_id": str(pens.pk)}, ["10.00"]),
            ({"campus_id": str(paper.campus_id)}, ["15.00", "20.00"]),
            ({"movement_type": "issue_out"}, ["15.00"]),
            ({"search": "pens"}, ["10.00"]),
            ({"search": "pn-1"}, ["10.00"]),
            ({"search": "req-9"}, ["15.00"]),
        )
        for params, expected in cases:
            with self.subTest(params):
                self.assertEqual(self.balances(**params), expected)

    def test_the_date_filters_use_the_schools_days(self) -> None:
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])
        item = stock_item(self.tenant)
        # 23:30 on the 9th and 00:30 on the 10th in Karachi (UTC+5).
        for hour, minute in ((18, 30), (19, 30)):
            moment = datetime.datetime(2026, 12, 9, hour, minute, tzinfo=datetime.UTC)
            with mock.patch(f"{SERVICES}.timezone.now", return_value=moment):
                self.post(item, "adjustment", 1, increase=True, reason="Count")

        self.assertEqual(self.balances(date__lte="2026-12-09"), ["1.00"])
        self.assertEqual(self.balances(date__gte="2026-12-10"), ["2.00"])
        both = self.balances(date__gte="2026-12-09", date__lte="2026-12-10")
        self.assertEqual(both, ["2.00", "1.00"])
        self.assertEqual(self.balances(date__lte="9999-12-31"), ["2.00", "1.00"])

    def add_movement(self) -> None:
        item = stock_item(self.tenant, quantity=None)
        self.post(item, "return_in", 1, issued_to_staff_id=staff_member(self.tenant).pk)

    def list_query_count(self, rows: int) -> int:
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(len(self.balances()), rows)
        return len(queries)

    def test_list_query_count_is_constant(self) -> None:
        self.add_movement()
        self.list_query_count(1)  # Fills the permission and feature caches.
        one = self.list_query_count(1)
        for _ in range(3):
            self.add_movement()

        self.assertEqual(self.list_query_count(4), one)


class ReorderNoticeTests(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, CREATE)
        self.item = self.watched_item()

    def watched_item(self) -> StockItem:
        return stock_item(
            self.tenant,
            campus=self.campus,
            name="Pens",
            unit="box",
            quantity=10,
            reorder_level=Decimal(5),
        )

    def notices(self) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key="inventory.stock-reorder-alert"))

    def test_reorder_notice_fires_on_crossing_only(self) -> None:
        steps = (
            ("issue_out", 4, 0),  # 6: still above the level.
            ("issue_out", 1, 1),  # 5: at the level.
            ("issue_out", 1, 1),  # 4: already below it.
            ("return_in", 2, 1),  # 6: above it again.
            ("issue_out", 3, 2),  # 3: crossed a second time.
        )
        for movement_type, quantity, expected in steps:
            response = self.move(self.item, movement_type, quantity)
            self.assertEqual(response.status_code, 201, response.content)
            balance = response.json()["data"]["balance_after"]
            with self.subTest(balance):
                self.assertEqual(len(self.notices()), expected)

    def test_the_notice_names_the_item_and_no_staff(self) -> None:
        teacher = staff_member(self.tenant, first_name="Sana")

        self.move(self.item, "issue_out", 6, issued_to_staff_id=str(teacher.pk))

        (notice,) = self.notices()
        self.assertEqual((notice.user_id, notice.category), (self.user.pk, "inventory"))
        self.assertEqual(notice.source_id, self.item.pk)
        self.assertIn("Pens", notice.body)
        self.assertIn("4.00 box", notice.body)
        self.assertIn("5.00", notice.body)
        self.assertNotIn("Sana", notice.title + notice.body)

    def test_only_who_reaches_the_items_campus_is_told(self) -> None:
        here, elsewhere, keyless = UserFactory.create_batch(3, tenant=self.tenant)
        grant(here, VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        grant(elsewhere, VIEW, scope=RecordScope.CAMPUS, scope_ref=campus(self.tenant).pk)
        grant(keyless, CREATE)

        self.move(self.item, "issue_out", 6)

        told = {notice.user_id for notice in self.notices()}
        self.assertEqual(told, {self.user.pk, here.pk})

    def test_a_retry_sends_no_second_notice(self) -> None:
        for _ in range(2):
            self.assertEqual(self.move(self.item, "issue_out", 6, key="k").status_code, 201)

        self.assertEqual(len(self.notices()), 1)

    def test_a_failed_notice_does_not_undo_the_movement(self) -> None:
        def fail_in_the_database(*args, **kwargs) -> None:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1/0")  # Breaks the transaction, unlike a plain exception.

        with mock.patch(f"{SERVICES}.notify", side_effect=fail_in_the_database) as notify:
            response = self.move(self.item, "issue_out", 6)

        notify.assert_called_once()
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(self.stored(self.item).current_quantity, 4)
        with tenant_context(self.tenant.id):
            self.assertEqual(StockMovement.objects.filter(movement_type="issue_out").count(), 1)
