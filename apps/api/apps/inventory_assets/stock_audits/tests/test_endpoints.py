"""`/inventory-stock-audits`: who may count, the sheet, counts, closing, canceling, the notice."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.inventory_assets.models import StockAdjustment, StockAudit, StockItem, StockItemStatus
from apps.inventory_assets.stock_adjustments.services import NOBODY_CAN_APPROVE
from apps.inventory_assets.stock_audits.services import MAX_LINES
from apps.inventory_assets.tests.base import (
    STOCK_ADJUSTMENTS_URL,
    STOCK_AUDITS_URL,
    StockTestCase,
)
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset_category,
    authenticate,
    campus,
    disable_feature,
    grant,
    grant_default_role,
    stock_adjustment,
    stock_audit,
    stock_item,
)
from core.audit.models import AuditLog
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VIEW = "inventory.stock-audit.view"
CREATE = "inventory.stock-audit.create"
UPDATE = "inventory.stock-audit.update"
KEYS = (VIEW, CREATE, UPDATE)
DECIDE = "inventory.stock-adjustment.approve"
VIEW_ADJUSTMENTS = "inventory.stock-adjustment.view"
SERVICES = "apps.inventory_assets.stock_audits.services"

NOTHING_TO_COUNT = "There are no stock items to count here."
BEING_COUNTED = "An open stock audit already covers some of these items. Close or cancel it first."
ALREADY_OPEN = "This campus and category already have an open stock audit."
NOT_ON_SHEET = "This item is not on the audit."
ADJUSTMENT_PENDING = "This item has a pending adjustment. Have it approved or rejected first."


class StockAuditTestCase(StockTestCase):
    """10 pens and 5 chalk are in store; the caller holds ``keys`` on every campus."""

    keys: tuple[str, ...] = KEYS

    def setUp(self) -> None:
        super().setUp()
        self.allow(*self.keys)
        self.pens = stock_item(self.tenant, name="Pens", campus=self.campus, quantity=10)
        self.chalk = stock_item(self.tenant, name="Chalk", campus=self.campus, quantity=5)

    def make(self, *lines, **fields) -> StockAudit:
        """An open audit of ``lines``, by default of the uncounted pens and chalk."""
        lines = lines or ((self.pens, None), (self.chalk, None))
        return stock_audit(self.tenant, lines=lines, **fields)

    def started(self, **body) -> StockAudit:
        response = self.start_audit(**body)
        self.assertEqual(response.status_code, 201, response.content)
        with tenant_context(self.tenant.id):
            return StockAudit.objects.get(pk=response.json()["data"]["id"])

    def assert_ok(self, response) -> dict:
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def sheet(self, row: StockAudit, **params) -> list[dict]:
        return self.assert_ok(self.client.get(f"{STOCK_AUDITS_URL}/{row.pk}/items", params))

    def sheet_names(self, row: StockAudit, **params) -> list[str]:
        return [line["stock_item_name"] for line in self.sheet(row, **params)]

    def adjustments(self) -> list[StockAdjustment]:
        with tenant_context(self.tenant.id):
            return list(StockAdjustment.objects.order_by("quantity_delta"))

    def audit_count(self) -> int:
        with tenant_context(self.tenant.id):
            return StockAudit.objects.count()

    def count_entries(self, row: StockAudit) -> list[AuditLog]:
        with tenant_context(self.tenant.id):
            entries = AuditLog.objects.filter(action="count", resource_id=str(row.pk))
            return list(entries.order_by("created_at"))


class StockAuditAccessTests(StockAuditTestCase):
    keys = ()

    def allow_here(self, *keys: str) -> None:
        grant(self.user, *keys, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

    def test_each_call_needs_its_own_key(self) -> None:
        self.adjustment_approver()
        elsewhere = stock_item(self.tenant, quantity=1)
        closing = self.make((stock_item(self.tenant, quantity=1), 1))
        canceling = stock_audit(self.tenant)
        row = self.make()
        attempts = (
            (VIEW, 200, lambda: self.client.get(STOCK_AUDITS_URL)),
            (VIEW, 200, lambda: self.client.get(f"{STOCK_AUDITS_URL}/{row.pk}")),
            (VIEW, 200, lambda: self.client.get(f"{STOCK_AUDITS_URL}/{row.pk}/items")),
            (CREATE, 201, lambda: self.start_audit(campus_id=elsewhere.campus_id)),
            (UPDATE, 200, lambda: self.enter_counts(row, [(self.pens, 9)])),
            (UPDATE, 200, lambda: self.change_audit(closing, "close")),
            (UPDATE, 200, lambda: self.change_audit(canceling, "cancel")),
        )
        for number, (key, expected, send) in enumerate(attempts):
            with self.subTest(number=number, key=key):
                caller = UserFactory(tenant=self.tenant)
                authenticate(self.client, caller)
                self.allow(*(other for other in KEYS if other != key), user=caller)
                self.assertEqual(send().status_code, 403)

                self.allow(key, user=caller)
                self.assertEqual(send().status_code, expected)

    def test_default_roles(self) -> None:
        """The store keeper counts, an admin reads, a teacher is refused."""
        cases = (
            ("store_keeper", 200, 201, 200),
            ("school_admin", 200, 403, 403),
            ("teacher", 403, 403, 403),
        )
        for slug, read, create, update in cases:
            with self.subTest(slug):
                caller = UserFactory(tenant=self.tenant)
                grant_default_role(caller, slug)
                authenticate(self.client, caller)
                place = stock_item(self.tenant, quantity=1).campus_id
                self.assertEqual(self.client.get(STOCK_AUDITS_URL).status_code, read)
                self.assertEqual(self.start_audit(campus_id=place).status_code, create)
                canceled = self.change_audit(stock_audit(self.tenant), "cancel")
                self.assertEqual(canceled.status_code, update)

    def test_the_module_switched_off_refuses(self) -> None:
        self.allow(*KEYS)
        row = self.make()
        sends = (
            lambda: self.client.get(STOCK_AUDITS_URL),
            lambda: self.client.get(f"{STOCK_AUDITS_URL}/{row.pk}/items"),
            lambda: self.enter_counts(row, [(self.pens, 9)]),
        )
        self.assertEqual([send().status_code for send in sends], [200, 200, 200])
        disable_feature(self.tenant, "module.inventory")

        self.assertEqual([send().status_code for send in sends], [403, 403, 403])

    def test_an_audit_of_another_campus_is_not_found(self) -> None:
        self.allow_here(*KEYS)
        self.adjustment_approver()
        here = self.make((self.pens, 9))
        ended = self.make((self.chalk, None), asset_category=asset_category(self.tenant))
        there = stock_audit(self.tenant)
        attempts = {
            "retrieve": (here, lambda row: self.client.get(f"{STOCK_AUDITS_URL}/{row.pk}")),
            "items": (here, lambda row: self.client.get(f"{STOCK_AUDITS_URL}/{row.pk}/items")),
            "count": (here, lambda row: self.enter_counts(row, [(self.pens, 8)])),
            "close": (here, lambda row: self.change_audit(row, "close")),
            "cancel": (ended, lambda row: self.change_audit(row, "cancel")),
        }
        for name, (mine, send) in attempts.items():
            with self.subTest(name):
                self.assertEqual(send(there).status_code, 404)
                self.assertEqual(send(mine).status_code, 200)

        listed = self.assert_ok(self.client.get(STOCK_AUDITS_URL))
        self.assertEqual({row["id"] for row in listed}, {str(here.pk), str(ended.pk)})
        self.assertEqual(self.stored_audit(there).status, "counting")

    def test_a_change_reaches_only_the_campuses_of_the_update_key(self) -> None:
        self.allow(VIEW)
        self.allow_here(UPDATE)
        item = stock_item(self.tenant, quantity=1)
        here, there = self.make(), self.make((item, 1))

        self.assertEqual(self.client.get(f"{STOCK_AUDITS_URL}/{there.pk}").status_code, 200)
        for name, send in {
            "count": lambda: self.enter_counts(there, [(item, 0)]),
            "close": lambda: self.change_audit(there, "close"),
            "cancel": lambda: self.change_audit(there, "cancel"),
        }.items():
            with self.subTest(name):
                self.assertEqual(send().status_code, 404)
        self.assert_ok(self.enter_counts(here, [(self.pens, 9)]))

    def test_an_audit_starts_only_on_a_campus_of_the_create_key(self) -> None:
        self.allow(VIEW)
        self.allow_here(CREATE)
        there = stock_item(self.tenant, quantity=1).campus_id

        refused = self.start_audit(campus_id=there)

        self.assert_says(refused, campus_id="Choose a campus you can use.")
        self.assertEqual(self.audit_count(), 0)
        self.started()


class StartStockAuditTests(StockAuditTestCase):
    def test_the_sheet_holds_what_there_is_to_count(self) -> None:
        inactive = StockItemStatus.INACTIVE
        for name, fields in {
            "Empty": {},
            "Old stock": {"status": inactive, "quantity": 2},
            "Retired": {"status": inactive},
            "Deleted": {"deleted_at": timezone.now()},
        }.items():
            stock_item(self.tenant, name=name, campus=self.campus, **fields)
        stock_item(self.tenant, name="Elsewhere", quantity=1)

        response = self.start_audit()

        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()["data"]
        self.assertEqual((data["status"], data["campus_name"]), ("counting", self.campus.name))
        self.assertIsNone(data["asset_category_id"])
        self.assertEqual(
            (data["item_count"], data["counted_count"], data["variance_count"]), (4, 0, 0)
        )
        with tenant_context(self.tenant.id):
            row = StockAudit.objects.get(pk=data["id"])
        self.assertEqual(self.sheet_names(row), ["Chalk", "Empty", "Old stock", "Pens"])
        self.assertEqual(self.audit_entry("create", row).after["item_count"], 4)

        stock_item(self.tenant, name="Late", campus=self.campus, quantity=1)
        self.assertEqual(self.sheet_names(row), ["Chalk", "Empty", "Old stock", "Pens"])

    def test_a_category_audit_leaves_out_its_subcategories(self) -> None:
        paper = asset_category(self.tenant, name="Paper")
        colored = asset_category(self.tenant, name="Colored paper", parent=paper)
        for name, category in (("A4", paper), ("Pink A4", colored)):
            stock_item(self.tenant, name=name, campus=self.campus, asset_category=category)

        row = self.started(asset_category_id=str(paper.pk))

        self.assertEqual(self.sheet_names(row), ["A4"])
        data = self.assert_ok(self.client.get(f"{STOCK_AUDITS_URL}/{row.pk}"))
        self.assertEqual(
            (data["asset_category_id"], data["asset_category_name"]), (str(paper.pk), "Paper")
        )

    def test_a_start_with_nothing_to_count_is_refused(self) -> None:
        empty = asset_category(self.tenant)
        for body in (
            {"campus_id": campus(self.tenant).pk},
            {"asset_category_id": str(empty.pk)},
        ):
            with self.subTest(body):
                self.assert_says(self.start_audit(**body), campus_id=NOTHING_TO_COUNT)
        self.assertEqual(self.audit_count(), 0)
        stock_item(self.tenant, campus=self.campus, asset_category=empty)
        self.started(asset_category_id=str(empty.pk))

    def test_a_start_names_a_usable_campus_and_category(self) -> None:
        closed = campus(self.tenant, name="Annex", is_active=False)
        deleted = asset_category(self.tenant, deleted_at=timezone.now())
        cases = (
            ({"campus_id": uuid.uuid4()}, {"campus_id": "Choose a campus you can use."}),
            ({"campus_id": closed.pk}, {"campus_id": "Campus 'Annex' is inactive."}),
            (
                {"asset_category_id": str(uuid.uuid4())},
                {"asset_category_id": "Choose an existing category."},
            ),
            (
                {"asset_category_id": str(deleted.pk)},
                {"asset_category_id": "Choose an existing category."},
            ),
        )
        for body, issues in cases:
            with self.subTest(body):
                self.assert_says(self.start_audit(**body), **issues)
        self.assertEqual(self.audit_count(), 0)
        self.started()

    def test_an_item_is_on_at_most_one_open_audit(self) -> None:
        paper = asset_category(self.tenant)
        stock_item(self.tenant, campus=self.campus, asset_category=paper, quantity=1)
        starts = ({"asset_category_id": str(paper.pk)}, {})
        for first, second in (starts, starts[::-1]):
            with self.subTest(first=first):
                row = self.started(**first)

                self.assert_says(self.start_audit(**second), campus_id=BEING_COUNTED)

                self.assert_ok(self.change_audit(row, "cancel"))
                self.assert_ok(self.change_audit(self.started(**second), "cancel"))
        self.assertEqual(self.audit_count(), 4)

    def test_one_open_audit_per_campus_and_category_including_null_category(self) -> None:
        """The open audit shares no item with the new one, so only the pair can refuse it."""
        for category in (None, asset_category(self.tenant)):
            with self.subTest(category=category):
                place = campus(self.tenant)
                fields = {"campus": place, "asset_category": category}
                retired = stock_item(self.tenant, status=StockItemStatus.INACTIVE, **fields)
                row = self.make((retired, None), **fields)
                stock_item(self.tenant, quantity=1, **fields)
                body = {
                    "campus_id": place.pk,
                    "asset_category_id": None if category is None else str(category.pk),
                }

                self.assert_says(self.start_audit(**body), campus_id=ALREADY_OPEN)

                self.assert_ok(self.change_audit(row, "cancel"))
                self.started(**body)


class StockAuditCampusTests(StockAuditTestCase):
    def test_a_campus_with_a_stock_audit_cannot_be_deleted(self) -> None:
        # The counted items belong to another campus, so only the audit is in the way.
        for status in ("counting", "closed", "canceled"):
            with self.subTest(status):
                place = campus(self.tenant)
                self.make(campus=place, status=status)
                self.assert_campus_kept(place, by="stock audits")


class CountStockTests(StockAuditTestCase):
    def test_expected_quantity_is_taken_when_the_count_is_entered(self) -> None:
        row = self.started()
        self.post(self.pens, "issue_out", 3)
        self.assertEqual({line["expected_quantity"] for line in self.sheet(row)}, {None})

        data = self.assert_ok(self.enter_counts(row, [(self.pens, 7)]))
        self.post(self.pens, "issue_out", 1)

        self.assertEqual((data["counted_count"], data["variance_count"]), (1, 0))
        chalk, pens = self.sheet(row)
        self.assertEqual(
            (pens["expected_quantity"], pens["counted_quantity"], pens["variance"]),
            ("7.00", "7.00", "0.00"),
        )
        self.assertIsNotNone(pens["counted_at"])
        self.assertEqual(
            (chalk["expected_quantity"], chalk["counted_quantity"], chalk["variance"]),
            (None, None, None),
        )

    def test_resending_a_count_after_an_issue_keeps_its_expected_quantity(self) -> None:
        row = self.make()
        self.assert_ok(self.enter_counts(row, [(self.pens, 8)]))
        first = self.sheet_line(row, self.pens)
        self.post(self.pens, "issue_out", 3)

        self.assert_ok(self.enter_counts(row, [(self.pens, "8.00")]))
        self.assertEqual(len(self.count_entries(row)), 1)
        self.assert_ok(self.enter_counts(row, [(self.pens, 8)], note="اردو 2 📦"))

        stored = self.sheet_line(row, self.pens)
        self.assertEqual((stored.expected_quantity, stored.counted_at), (10, first.counted_at))
        self.assertEqual(stored.note, "اردو 2 📦")
        self.assertEqual(len(self.count_entries(row)), 2)

        # A different count is a new count.
        self.assert_ok(self.enter_counts(row, [(self.pens, 6)]))
        recounted = self.sheet_line(row, self.pens)
        self.assertEqual((recounted.expected_quantity, recounted.counted_quantity), (7, 6))
        self.assertEqual(recounted.note, "اردو 2 📦")

    def test_a_cleared_count_can_be_taken_afresh(self) -> None:
        row = self.make((self.pens, 8), (self.chalk, 5))
        self.post(self.pens, "issue_out", 3)

        data = self.assert_ok(self.enter_counts(row, [(self.pens, None)]))

        self.assertEqual((data["counted_count"], data["variance_count"]), (1, 0))
        cleared = self.sheet_line(row, self.pens)
        self.assertEqual(
            (cleared.expected_quantity, cleared.counted_quantity, cleared.counted_at),
            (None, None, None),
        )
        self.assert_ok(self.enter_counts(row, [(self.pens, 8)]))
        self.assertEqual(self.sheet_line(row, self.pens).expected_quantity, 7)

    def test_an_item_with_a_pending_adjustment_cannot_be_counted(self) -> None:
        row = self.make((self.pens, 8), (self.chalk, None))
        pending = stock_adjustment(self.tenant, stock_item=self.pens)

        refused = self.enter_counts(row, [(self.chalk, 4), (self.pens, 7)])

        self.assert_says(refused, items__1__counted_quantity=ADJUSTMENT_PENDING)
        self.assertEqual(self.sheet_line(row, self.pens).counted_quantity, 8)
        self.assertIsNone(self.sheet_line(row, self.chalk).counted_quantity)
        # Neither a resend nor clearing takes a new count.
        self.assert_ok(self.enter_counts(row, [(self.chalk, 4), (self.pens, 8)]))
        self.assert_ok(self.enter_counts(row, [(self.pens, None)]))

        with tenant_context(self.tenant.id):
            StockAdjustment.objects.filter(pk=pending.pk).update(
                status="rejected",
                decided_by=uuid.uuid4(),
                decided_at=timezone.now(),
                decision_note="No",
            )
        self.assert_ok(self.enter_counts(row, [(self.pens, 7)]))

    def test_a_deleted_item_cannot_be_counted(self) -> None:
        row = self.make((self.pens, None), (self.chalk, 5))
        with tenant_context(self.tenant.id):
            StockItem.objects.filter(pk=self.chalk.pk).update(deleted_at=timezone.now())

        refused = self.enter_counts(row, [(self.pens, 8), (self.chalk, 4)])

        self.assert_says(refused, items__1__stock_item_id="Choose an existing stock item.")
        self.assertIsNone(self.sheet_line(row, self.pens).counted_quantity)
        self.assertEqual(self.sheet_line(row, self.chalk).counted_quantity, 5)
        # Neither a resend nor clearing takes a new count.
        self.assert_ok(self.enter_counts(row, [(self.pens, 8), (self.chalk, 5)]))
        self.assert_ok(self.enter_counts(row, [(self.chalk, None)]))

    def test_one_bad_line_saves_no_line(self) -> None:
        row = self.make((self.pens, None))
        strangers = {
            "not on the sheet": self.chalk.pk,
            "another campus": stock_item(self.tenant, quantity=1).pk,
            "unknown": uuid.uuid4(),
        }
        for name, item_id in strangers.items():
            with self.subTest(name):
                stranger = mock.Mock(pk=item_id)
                refused = self.enter_counts(row, [(self.pens, 8), (stranger, 1)])
                self.assert_says(refused, items__1__stock_item_id=NOT_ON_SHEET)
        twice = self.enter_counts(row, [(self.pens, 8), (self.pens, 9)])
        self.assert_says(twice, items__1__stock_item_id="List each item once.")

        self.assertIsNone(self.sheet_line(row, self.pens).counted_quantity)
        self.assertEqual(self.count_entries(row), [])
        self.assert_ok(self.enter_counts(row, [(self.pens, 8)]))
        self.assertEqual(self.sheet_line(row, self.pens).counted_quantity, 8)

    def test_malformed_counts_are_refused(self) -> None:
        row = self.make()
        pens = str(self.pens.pk)
        line = {"stock_item_id": pens, "counted_quantity": "8"}
        cases = (
            ([], "items.non_field_errors"),
            ([line] * (MAX_LINES + 1), "items.non_field_errors"),
            ([line | {"counted_quantity": "-1"}], "items.0.counted_quantity"),
            ([line | {"counted_quantity": "1.005"}], "items.0.counted_quantity"),
            ([{"stock_item_id": pens}], "items.0.counted_quantity"),
            ([line | {"stock_item_id": "pens"}], "items.0.stock_item_id"),
            ([line | {"note": "x" * 501}], "items.0.note"),
        )
        url = f"{STOCK_AUDITS_URL}/{row.pk}/items"
        for number, (items, field) in enumerate(cases):
            with self.subTest(number=number, field=field):
                response = self.client.patch(url, {"items": items}, format="json")
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {field})
        self.assertIsNone(self.sheet_line(row, self.pens).counted_quantity)
        self.assert_ok(self.client.patch(url, {"items": [line]}, format="json"))

    def test_the_audit_log_holds_the_changed_lines_only(self) -> None:
        row = self.make((self.pens, 8), (self.chalk, 5))

        self.assert_ok(self.enter_counts(row, [(self.pens, 7), (self.chalk, 5)]))

        entry = self.audit_entry("count", row)
        pens = {"stock_item_id": str(self.pens.pk), "note": ""}
        self.assertEqual(entry.before, {"items": [pens | {"counted_quantity": "8.00"}]})
        self.assertEqual(entry.after, {"items": [pens | {"counted_quantity": "7.00"}]})

    def test_counts_are_refused_after_close(self) -> None:
        self.adjustment_approver()
        for action, status in (("close", "closed"), ("cancel", "canceled")):
            with self.subTest(action):
                item = stock_item(self.tenant, quantity=10)
                row = self.make((item, None))
                self.assert_ok(self.enter_counts(row, [(item, 8)]))
                self.assert_ok(self.change_audit(row, action))

                refused = self.enter_counts(row, [(item, 7)])

                self.assert_says(refused, status=f"This audit is already {status}.")
                self.assertEqual(self.sheet_line(row, item).counted_quantity, 8)

    def test_entering_counts_takes_the_same_queries_for_any_number_of_lines(self) -> None:
        def query_count(size: int) -> int:
            items = [stock_item(self.tenant, campus=self.campus) for _ in range(size)]
            category = asset_category(self.tenant)
            row = self.make(*((item, None) for item in items), asset_category=category)
            with CaptureQueriesContext(connection) as queries:
                data = self.assert_ok(self.enter_counts(row, [(item, 1) for item in items]))
            self.assertEqual(data["variance_count"], size)
            return len(queries)

        query_count(1)  # Fills the permission and feature caches.
        self.assertEqual(query_count(1), query_count(4))


class CloseStockAuditTests(StockAuditTestCase):
    keys = (*KEYS, VIEW_ADJUSTMENTS)

    def setUp(self) -> None:
        super().setUp()
        self.approver = self.adjustment_approver()

    def as_approver(self) -> None:
        self.allow(VIEW_ADJUSTMENTS, user=self.approver)
        authenticate(self.client, self.approver)

    def test_closing_an_audit_keeps_issues_made_during_the_count(self) -> None:
        row = self.started()
        self.assert_ok(self.enter_counts(row, [(self.pens, 8)]))
        self.post(self.pens, "issue_out", 3)

        self.assert_ok(self.change_audit(row, "close"))

        self.assertEqual(self.holding(self.pens)[0], 7)
        (adjustment,) = self.adjustments()
        self.as_approver()
        self.assert_ok(self.decide(adjustment, "approve"))
        self.assertEqual(self.holding(self.pens)[0], 5)

    def test_close_creates_one_pending_adjustment_per_variance(self) -> None:
        glue = stock_item(self.tenant, name="Glue", campus=self.campus, quantity=2)
        row = self.make((self.pens, 8), (self.chalk, 6), (glue, 2))
        separate = stock_adjustment(self.tenant)

        data = self.assert_ok(self.change_audit(row, "close"))

        self.assertEqual((data["status"], data["closed_by"]), ("closed", str(self.user.pk)))
        self.assertIsNotNone(data["closed_at"])
        raised = self.assert_ok(
            self.client.get(STOCK_ADJUSTMENTS_URL, {"stock_audit_id": str(row.pk)})
        )
        self.assertEqual(
            {line["stock_item_name"]: (line["quantity_delta"], line["reason"]) for line in raised},
            {
                "Pens": ("-2.00", "Stock audit: expected 10.00, counted 8.00."),
                "Chalk": ("1.00", "Stock audit: expected 5.00, counted 6.00."),
            },
        )
        for field, value in {
            "kind": "adjustment",
            "status": "pending",
            "requested_by": str(self.user.pk),
            "stock_audit_id": str(row.pk),
        }.items():
            with self.subTest(field):
                self.assertEqual([line[field] for line in raised], [value, value])
        everything = self.assert_ok(self.client.get(STOCK_ADJUSTMENTS_URL))
        links = {line["id"]: line["stock_audit_id"] for line in everything}
        self.assertEqual(len(links), 3)
        self.assertIsNone(links[str(separate.pk)])
        self.assertEqual((self.holding(self.pens)[0], self.holding(self.chalk)[0]), (10, 5))
        entry = self.audit_entry("close", row)
        self.assertEqual((entry.before["status"], entry.after["status"]), ("counting", "closed"))
        self.assertEqual((entry.after["counted_count"], entry.after["adjustment_count"]), (3, 2))

    def test_uncounted_items_are_listed_not_treated_as_zero(self) -> None:
        row = self.make()
        self.assert_ok(self.enter_counts(row, [(self.pens, 0)]))

        self.assertEqual(self.sheet_names(row, counted="false"), ["Chalk"])
        self.assertEqual(self.sheet_names(row, counted="true"), ["Pens"])
        data = self.assert_ok(self.change_audit(row, "close"))

        self.assertEqual((data["item_count"], data["counted_count"]), (2, 1))
        (adjustment,) = self.adjustments()
        self.assertEqual((adjustment.stock_item_id, adjustment.quantity_delta), (self.pens.pk, -10))
        self.assertEqual(self.sheet_names(row, counted="false"), ["Chalk"])

    def test_second_close_is_refused(self) -> None:
        row = self.make((self.pens, 8))
        self.assert_ok(self.change_audit(row, "close"))

        for action in ("close", "cancel"):
            with self.subTest(action):
                refused = self.change_audit(row, action)
                self.assert_says(refused, status="This audit is already closed.")
        self.assertEqual(len(self.adjustments()), 1)
        self.assertEqual(self.stored_audit(row).status, "closed")

    def test_an_audit_without_a_count_cannot_be_closed(self) -> None:
        row = self.make()

        refused = self.change_audit(row, "close")

        self.assert_says(refused, items="Count at least one item, or cancel the audit.")
        self.assertEqual(self.stored_audit(row).status, "counting")
        self.assert_ok(self.enter_counts(row, [(self.pens, 10)]))
        self.assert_ok(self.change_audit(row, "close"))

    def test_the_closer_cannot_approve_the_adjustments(self) -> None:
        self.allow(DECIDE)
        self.assert_ok(self.change_audit(self.make((self.pens, 8)), "close"))
        (adjustment,) = self.adjustments()

        refused = self.decide(adjustment, "approve")

        self.assert_says(
            refused, decided_by="The user who requested an adjustment cannot decide it."
        )
        self.assertEqual(self.holding(self.pens)[0], 10)
        self.as_approver()
        self.assert_ok(self.decide(adjustment, "approve"))
        self.assertEqual(self.holding(self.pens)[0], 8)

    def test_an_adjustment_requested_after_the_count_stays_a_separate_request(self) -> None:
        row = self.make((self.pens, 8))
        separate = stock_adjustment(self.tenant, stock_item=self.pens, quantity_delta=Decimal(-1))

        self.assert_ok(self.change_audit(row, "close"))

        raised, before = self.adjustments()
        self.assertEqual((raised.quantity_delta, raised.stock_audit_id), (-2, row.pk))
        self.assertEqual((before.pk, before.stock_audit_id), (separate.pk, None))

    def test_cancel_keeps_the_counts_and_raises_no_adjustment(self) -> None:
        row = self.make((self.pens, 8))
        closed = self.make((self.chalk, 4), asset_category=asset_category(self.tenant))

        data = self.assert_ok(self.change_audit(row, "cancel"))

        self.assertEqual((data["status"], data["closed_by"]), ("canceled", str(self.user.pk)))
        self.assertEqual(self.sheet_line(row, self.pens).counted_quantity, 8)
        entry = self.audit_entry("cancel", row)
        self.assertEqual((entry.before["status"], entry.after["status"]), ("counting", "canceled"))
        self.assert_says(self.change_audit(row, "close"), status="This audit is already canceled.")
        self.assertEqual(self.adjustments(), [])
        self.assert_ok(self.change_audit(closed, "close"))
        self.assertEqual(len(self.adjustments()), 1)

    def test_a_close_takes_the_same_queries_for_any_number_of_differences(self) -> None:
        def query_count(size: int) -> int:
            lines = [(stock_item(self.tenant, campus=self.campus), 1) for _ in range(size)]
            row = self.make(*lines, asset_category=asset_category(self.tenant))
            before = len(self.adjustments())
            with CaptureQueriesContext(connection) as queries:
                self.assert_ok(self.change_audit(row, "close"))
            self.assertEqual(len(self.adjustments()) - before, size)
            return len(queries)

        query_count(1)  # Fills the permission and feature caches.
        self.assertEqual(query_count(1), query_count(4))


class SoleApproverTests(StockAuditTestCase):
    """The closer may approve adjustments, but never their own."""

    keys = (*KEYS, DECIDE)

    def test_a_close_with_differences_nobody_else_can_approve_is_refused(self) -> None:
        row = self.make((self.pens, 8), (self.chalk, 5))

        refused = self.change_audit(row, "close")

        self.assert_says(refused, decided_by=NOBODY_CAN_APPROVE)
        self.assertEqual(self.stored_audit(row).status, "counting")
        self.assertEqual(self.adjustments(), [])

        self.adjustment_approver()
        self.assert_ok(self.change_audit(row, "close"))
        self.assertEqual(len(self.adjustments()), 1)

    def test_a_close_without_a_difference_needs_no_approver(self) -> None:
        self.assert_ok(self.change_audit(self.make((self.pens, 10)), "close"))


class StockAuditNoticeTests(StockAuditTestCase):
    def notices(self) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key="inventory.stock-audit-closed"))

    def test_a_close_sends_one_notice_to_the_approvers_of_the_campus(self) -> None:
        here, elsewhere, keyless = UserFactory.create_batch(3, tenant=self.tenant)
        grant(here, DECIDE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        grant(elsewhere, DECIDE, scope=RecordScope.CAMPUS, scope_ref=campus(self.tenant).pk)
        grant(keyless, *KEYS)
        self.allow(DECIDE)
        self.user.first_name = "Sana"
        with tenant_context(self.tenant.id):
            self.user.save(update_fields=["first_name"])
        row = self.make((self.pens, 8), (self.chalk, 4))

        self.assert_ok(self.change_audit(row, "close"))

        (notice,) = self.notices()
        self.assertEqual((notice.user_id, notice.category), (here.pk, "inventory"))
        self.assertEqual(notice.source_id, row.pk)
        self.assertIn(self.campus.name, notice.body)
        self.assertIn("waiting for approval: 2.", notice.body)
        self.assertNotIn("Sana", notice.title + notice.body)
        with tenant_context(self.tenant.id):
            per_adjustment = Notification.objects.filter(
                event_key="inventory.stock-adjustment-request"
            )
            self.assertFalse(per_adjustment.exists())

    def test_a_close_without_a_difference_sends_no_notice(self) -> None:
        grant(UserFactory(tenant=self.tenant), DECIDE)
        self.assert_ok(self.change_audit(self.make((self.pens, 10)), "close"))
        self.assertEqual(self.notices(), [])

        self.assert_ok(self.change_audit(self.make((self.pens, 9)), "close"))
        self.assertEqual(len(self.notices()), 1)

    def test_a_failed_notice_does_not_undo_the_close(self) -> None:
        def fail_in_the_database(*args, **kwargs) -> None:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1/0")  # Breaks the transaction, unlike a plain exception.

        grant(UserFactory(tenant=self.tenant), DECIDE)
        row = self.make((self.pens, 8))
        with mock.patch(f"{SERVICES}.notify", side_effect=fail_in_the_database) as notify:
            self.assert_ok(self.change_audit(row, "close"))

        notify.assert_called_once()
        self.assertEqual(self.stored_audit(row).status, "closed")
        self.assertEqual(len(self.adjustments()), 1)


class ReadStockAuditTests(StockAuditTestCase):
    def ids(self, **params) -> list[str]:
        return [row["id"] for row in self.assert_ok(self.client.get(STOCK_AUDITS_URL, params))]

    def test_the_list_filters_and_sorts(self) -> None:
        now = timezone.now()
        first = self.make((self.pens, 8), started_at=now - datetime.timedelta(days=1))
        second = stock_audit(self.tenant, status="closed", started_at=now)

        self.assertEqual(self.ids(), [str(second.pk), str(first.pk)])
        self.assertEqual(self.ids(ordering="started_at"), [str(first.pk), str(second.pk)])
        cases = (
            ({"status": "counting"}, first),
            ({"status": "closed"}, second),
            ({"campus_id": str(self.campus.pk)}, first),
            ({"campus_id": str(second.campus_id)}, second),
        )
        for params, expected in cases:
            with self.subTest(params):
                self.assertEqual(self.ids(**params), [str(expected.pk)])

    def test_an_audit_shows_how_far_the_count_is(self) -> None:
        glue = stock_item(self.tenant, campus=self.campus, quantity=2)
        row = self.make((self.pens, 8), (self.chalk, 5), (glue, None))

        listed = self.assert_ok(self.client.get(STOCK_AUDITS_URL))
        retrieved = self.assert_ok(self.client.get(f"{STOCK_AUDITS_URL}/{row.pk}"))

        self.assertEqual(listed, [retrieved])
        self.assertEqual(
            [retrieved[f"{name}_count"] for name in ("item", "counted", "variance")], [3, 2, 1]
        )

    def test_the_sheet_is_paged_by_name_then_id(self) -> None:
        twins = [
            stock_item(self.tenant, name="Glue", unit="box", sku=sku, campus=self.campus)
            for sku in ("G-1", "G-2")
        ]
        row = self.make(*((item, None) for item in (self.pens, *twins, self.chalk)))
        glue = [item.sku for item in sorted(twins, key=lambda item: item.pk)]

        self.assertEqual(self.sheet_names(row), ["Chalk", "Glue", "Glue", "Pens"])
        self.assertEqual([line["sku"] for line in self.sheet(row)][1:3], glue)
        second_page = self.sheet(row, page=2, page_size=3)
        self.assertEqual([line["stock_item_id"] for line in second_page], [str(self.pens.pk)])
        # `variance` is not a column, so sorting by it must be ignored, not fail.
        self.assertEqual(
            self.sheet_names(row, ordering="-variance"), ["Chalk", "Glue", "Glue", "Pens"]
        )

    def test_a_filter_that_matches_no_line_is_an_empty_page(self) -> None:
        row = self.make()

        self.assertEqual(self.sheet(row, counted="true"), [])
        unknown = self.client.get(f"{STOCK_AUDITS_URL}/{uuid.uuid4()}/items", {"counted": "true"})
        self.assertEqual(unknown.status_code, 404)

    def test_an_audit_has_no_edit_or_delete(self) -> None:
        url = f"{STOCK_AUDITS_URL}/{self.make().pk}"

        self.assertEqual(self.client.get(url).status_code, 200)
        for method in ("patch", "put", "delete"):
            with self.subTest(method):
                self.assertEqual(getattr(self.client, method)(url).status_code, 405)

    def list_query_count(self, rows: int) -> int:
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(len(self.ids()), rows)
        return len(queries)

    def test_list_query_count_is_constant(self) -> None:
        category = asset_category(self.tenant)
        self.make(asset_category=category)
        self.list_query_count(1)  # Fills the permission and feature caches.
        one = self.list_query_count(1)
        for _ in range(3):
            stock_audit(self.tenant, asset_category=category)

        self.assertEqual(self.list_query_count(4), one)

    def test_sheet_query_count_is_constant(self) -> None:
        def query_count(size: int) -> int:
            lines = [(stock_item(self.tenant), None) for _ in range(size)]
            row = self.make(*lines)
            with CaptureQueriesContext(connection) as queries:
                self.assertEqual(len(self.sheet(row)), size)
            return len(queries)

        query_count(1)  # Fills the permission and feature caches.
        self.assertEqual(query_count(1), query_count(4))
