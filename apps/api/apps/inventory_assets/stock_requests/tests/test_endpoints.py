"""`/stock-requests` and `/stock-catalog`: who sees what, each step, the list and the notices."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.inventory_assets.models import StockItemStatus, StockRequest, StockRequestItem
from apps.inventory_assets.tests.base import (
    STOCK_CATALOG_CAMPUSES_URL,
    STOCK_CATALOG_URL,
    STOCK_REQUESTS_URL,
    StockTestCase,
)
from apps.inventory_assets.tests.factories import (
    UserFactory,
    authenticate,
    campus,
    configure_inventory,
    disable_feature,
    grant,
    grant_default_role,
    staff_member,
    stock_item,
    stock_request,
)
from apps.staff_management.models import EXITED_EMPLOYMENT_STATUSES
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VIEW = "inventory.stock-request.view"
CREATE = "inventory.stock-request.create"
FULFIL = "inventory.stock-request.fulfil"
APPROVE = "inventory.stock-request.approve"
KEYS = {VIEW, CREATE, FULFIL, APPROVE}
SERVICES = "apps.inventory_assets.stock_requests.services"

WAITING = "This request is waiting for approval."
UNKNOWN_CAMPUS = "Choose a campus you can use."
UNKNOWN_ITEM = "Choose an existing stock item."
LISTED_TWICE = "List each item once."


class StockRequestTestCase(StockTestCase):
    """``self.staff`` is the caller's own staff record; 10 pens and 5 chalk are in store."""

    keys: tuple[str, ...] = ()

    def setUp(self) -> None:
        super().setUp()
        self.allow(*self.keys)
        self.staff = staff_member(self.tenant, campus=self.campus, user_id=self.user.pk)
        self.pens = stock_item(self.tenant, name="Pens", campus=self.campus, quantity=10)
        self.chalk = stock_item(self.tenant, name="Chalk", campus=self.campus, quantity=5)

    def make(self, lines=None, **fields) -> StockRequest:
        """A request for 4 pens by someone else, unless the arguments say more."""
        return stock_request(self.tenant, lines=lines or [(self.pens, 4)], **fields)

    def require_approval(self, required: bool = True) -> None:
        configure_inventory(self.tenant, stock_requests_need_approval=required)

    def assert_ok(self, response, status: str) -> dict:
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual(data["status"], status)
        return data

    def assert_untouched(self, row: StockRequest) -> None:
        """Still submitted and undecided, with nothing issued and no stock moved."""
        stored = self.stored_request(row)
        self.assertEqual((stored.status, stored.decided_by), ("submitted", None))
        self.assertEqual(set(self.issued(row).values()), {Decimal(0)})
        self.assertEqual(self.balances(), (10, 5))

    def balances(self) -> tuple[Decimal, Decimal]:
        return self.holding(self.pens)[0], self.holding(self.chalk)[0]

    def row_counts(self) -> tuple[int, int]:
        with tenant_context(self.tenant.id):
            return StockRequest.objects.count(), StockRequestItem.objects.count()

    def ids(self, **params) -> list[str]:
        response = self.client.get(STOCK_REQUESTS_URL, params)
        self.assertEqual(response.status_code, 200, response.content)
        return [row["id"] for row in response.json()["data"]]

    def catalog(self, **params) -> list[str]:
        return self.names(self.client.get(STOCK_CATALOG_URL, params))

    def retrieve(self, row: StockRequest):
        return self.client.get(f"{STOCK_REQUESTS_URL}/{row.pk}")


class StockRequestPermissionTests(StockRequestTestCase):
    def test_each_action_needs_its_own_key(self) -> None:
        def own_row(caller_staff) -> StockRequest:
            return self.make(requested_by_staff=caller_staff)

        cases = {
            "catalog": (VIEW, lambda own: self.client.get(STOCK_CATALOG_URL), 200),
            "catalog campuses": (
                VIEW,
                lambda own: self.client.get(STOCK_CATALOG_CAMPUSES_URL),
                200,
            ),
            "list": (VIEW, lambda own: self.client.get(STOCK_REQUESTS_URL), 200),
            "retrieve": (VIEW, lambda own: self.retrieve(own_row(own)), 200),
            "create": (CREATE, lambda own: self.request_stock([(self.pens, 1)]), 201),
            "cancel": (CREATE, lambda own: self.change_request(own_row(own), "cancel"), 200),
            "approve": (APPROVE, lambda own: self.change_request(self.make(), "approve"), 200),
            "reject": (
                APPROVE,
                lambda own: self.change_request(self.make(), "reject", decision_note="No"),
                200,
            ),
            "issue": (FULFIL, lambda own: self.issue(self.make(), [(self.pens, 1)]), 200),
        }
        for name, (key, send, expected) in cases.items():
            with self.subTest(name):
                caller = UserFactory(tenant=self.tenant)
                own = staff_member(self.tenant, campus=self.campus, user_id=caller.pk)
                authenticate(self.client, caller)
                self.allow(*(KEYS - {key}), user=caller)
                self.assertEqual(send(own).status_code, 403)
                self.allow(key, user=caller)
                self.assertEqual(send(own).status_code, expected)

    def test_default_roles(self) -> None:
        """All staff request; only the store issues and only an admin approves."""
        cases = (
            ("teacher", 200, 201, 403, 403),
            ("store_keeper", 200, 201, 403, 200),
            ("school_admin", 200, 201, 200, 403),
            ("student", 403, 403, 403, 403),
        )
        for slug, read, create, approve, issue in cases:
            with self.subTest(slug):
                caller = UserFactory(tenant=self.tenant)
                staff_member(self.tenant, campus=self.campus, user_id=caller.pk)
                grant_default_role(caller, slug)
                authenticate(self.client, caller)
                self.assertEqual(self.client.get(STOCK_CATALOG_URL).status_code, read)
                self.assertEqual(self.client.get(STOCK_REQUESTS_URL).status_code, read)
                self.assertEqual(self.request_stock([(self.pens, 1)]).status_code, create)
                approved = self.change_request(self.make(), "approve")
                self.assertEqual(approved.status_code, approve)
                issued = self.issue(self.make(), [(self.pens, 1)])
                self.assertEqual(issued.status_code, issue)

    def test_the_module_switched_off_refuses(self) -> None:
        self.allow(*KEYS)
        sends = (
            lambda: self.client.get(STOCK_CATALOG_URL),
            lambda: self.client.get(STOCK_CATALOG_CAMPUSES_URL),
            lambda: self.client.get(STOCK_REQUESTS_URL),
            lambda: self.request_stock([(self.pens, 1)]),
        )
        self.assertEqual([send().status_code for send in sends], [200, 200, 200, 201])
        disable_feature(self.tenant, "module.inventory")

        self.assertEqual([send().status_code for send in sends], [403, 403, 403, 403])
        self.assertEqual(self.row_counts(), (1, 1))


class StockRequestVisibilityTests(StockRequestTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.elsewhere = campus(self.tenant)
        self.mine = self.make(requested_by_staff=self.staff)
        self.other_here = self.make()
        far_item = stock_item(self.tenant, campus=self.elsewhere, quantity=10)
        self.far_item = far_item
        self.other_there = self.make([(far_item, 4)])
        self.mine_there = self.make([(far_item, 4)], requested_by_staff=self.staff)

    def allow_here(self, *keys: str) -> None:
        grant(self.user, *keys, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

    def assert_sees(self, *expected: StockRequest) -> None:
        """Lists exactly ``expected``, each once, and can open those and no others."""
        self.assertEqual(sorted(self.ids()), sorted(str(row.pk) for row in expected))
        for row in (self.mine, self.other_here, self.other_there, self.mine_there):
            with self.subTest(row=row.pk):
                status = 200 if row in expected else 404
                self.assertEqual(self.retrieve(row).status_code, status)

    def test_teacher_sees_only_own_requests_and_keeper_sees_all_in_scope(self) -> None:
        self.allow(VIEW, CREATE)
        self.assert_sees(self.mine, self.mine_there)

        self.allow_here(FULFIL)
        self.assert_sees(self.mine, self.other_here, self.mine_there)

    def test_an_approver_sees_all_in_scope(self) -> None:
        self.allow(VIEW)
        self.allow_here(APPROVE)

        self.assert_sees(self.mine, self.other_here, self.mine_there)

    def test_a_holder_of_both_wide_keys_gets_each_request_once(self) -> None:
        self.allow(*KEYS)

        self.assert_sees(self.mine, self.other_here, self.other_there, self.mine_there)

    def test_mine_narrows_a_school_admin_to_their_own_requests(self) -> None:
        grant_default_role(self.user, "school_admin")
        everyone = sorted(self.ids())
        self.assertIn(str(self.other_here.pk), everyone)

        own = sorted(str(row.pk) for row in (self.mine, self.mine_there))
        self.assertEqual(sorted(self.ids(mine="true")), own)
        self.assertEqual(sorted(self.ids(mine="false")), everyone)

    def test_mine_is_empty_without_a_live_staff_record(self) -> None:
        self.allow(*KEYS)
        self.assertEqual(len(self.ids(mine="true")), 2)
        with tenant_context(self.tenant.id):
            type(self.staff).objects.filter(pk=self.staff.pk).update(deleted_at=timezone.now())
        self.assertEqual(self.ids(mine="true"), [])

        stranger = UserFactory(tenant=self.tenant)
        self.allow(*KEYS, user=stranger)
        authenticate(self.client, stranger)
        self.assertEqual(len(self.ids()), 4)
        self.assertEqual(self.ids(mine="true"), [])

    def test_a_deleted_staff_record_no_longer_shows_its_requests(self) -> None:
        self.allow(VIEW)
        self.assertEqual(len(self.ids()), 2)
        with tenant_context(self.tenant.id):
            self.staff.deleted_at = timezone.now()
            self.staff.save(update_fields=["deleted_at"])

        self.assertEqual(self.ids(), [])

    def test_an_action_on_another_campus_is_not_found(self) -> None:
        self.allow(VIEW, CREATE)
        self.allow_here(FULFIL, APPROVE)
        attempts = {
            "approve": lambda row, item: self.change_request(row, "approve"),
            "reject": lambda row, item: self.change_request(row, "reject", decision_note="No"),
            "issue": lambda row, item: self.issue(row, [(item, 1)]),
        }
        for name, send in attempts.items():
            with self.subTest(name):
                self.assertEqual(send(self.other_there, self.far_item).status_code, 404)
                # Seen because it is the caller's own, yet outside the key's campus.
                self.assertEqual(send(self.mine_there, self.far_item).status_code, 404)
                self.assertEqual(send(self.make(), self.pens).status_code, 200)
        self.assertEqual(self.stored_request(self.other_there).status, "submitted")
        self.assertEqual(self.stored_request(self.mine_there).status, "submitted")

    def test_only_the_requester_can_cancel(self) -> None:
        self.allow(*KEYS)

        self.assertEqual(self.change_request(self.other_here, "cancel").status_code, 404)
        self.assertEqual(self.stored_request(self.other_here).status, "submitted")
        self.assert_ok(self.change_request(self.mine, "cancel"), "canceled")


class SubmitTests(StockRequestTestCase):
    keys = (VIEW, CREATE)

    def assert_nothing_recorded(self) -> None:
        self.assertEqual(self.row_counts(), (0, 0))

    def test_a_request_is_recorded_for_the_caller_and_moves_nothing(self) -> None:
        purpose = "اردو کے لیے ✏️"
        response = self.request_stock(
            [(self.pens, "2.5"), (self.chalk, 50)],
            needed_by="2027-01-15",
            purpose=purpose,
            requested_by_staff_id=str(staff_member(self.tenant).pk),
        )

        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()["data"]
        lines = {
            line["item_name"]: (line["item_id"], line["quantity"], line["issued_quantity"])
            for line in data.pop("items")
        }
        # More than the store holds is fine: a request reserves nothing.
        self.assertEqual(
            lines,
            {
                "Pens": (str(self.pens.pk), "2.50", "0.00"),
                "Chalk": (str(self.chalk.pk), "50.00", "0.00"),
            },
        )
        with tenant_context(self.tenant.id):
            row = StockRequest.objects.get()
            name = self.staff.full_name
        self.assertEqual(
            {key: value for key, value in data.items() if key not in ("created_at", "updated_at")},
            {
                "id": str(row.pk),
                "requested_by_staff_id": str(self.staff.pk),
                "requested_by_staff_name": name,
                "campus_id": str(self.campus.pk),
                "campus_name": self.campus.name,
                "needed_by": "2027-01-15",
                "purpose": purpose,
                "status": "submitted",
                "decided_by": None,
                "decided_at": None,
                "decision_note": "",
            },
        )
        self.assertEqual(row.created_by, self.user.pk)
        self.assertEqual(self.balances(), (10, 5))
        self.assertEqual(self.audit_entry("create", row).after["status"], "submitted")

    def test_an_item_appears_once_per_request(self) -> None:
        response = self.request_stock([(self.pens, 1), (self.chalk, 1), (self.pens, 2)])

        self.assert_says(response, items__2__item_id=LISTED_TWICE)
        self.assert_nothing_recorded()

    def test_the_caller_needs_a_live_staff_record(self) -> None:
        def change(**fields) -> None:
            with tenant_context(self.tenant.id):
                type(self.staff).objects.filter(pk=self.staff.pk).update(**fields)

        unlinked = "Your account is not linked to a staff record."
        left = "This staff member has left the school."
        cases = [
            *(({"employment_status": status}, left) for status in EXITED_EMPLOYMENT_STATUSES),
            ({"deleted_at": timezone.now()}, unlinked),
            ({"deleted_at": None, "employment_status": "active", "user_id": None}, unlinked),
        ]
        for fields, message in cases:
            with self.subTest(fields):
                change(**fields)
                response = self.request_stock([(self.pens, 1)])
                self.assert_says(response, requested_by_staff_id=message)
        self.assert_nothing_recorded()

        change(user_id=self.user.pk)
        self.assertEqual(self.request_stock([(self.pens, 1)]).status_code, 201)

    def test_an_item_that_cannot_be_requested_gets_one_answer(self) -> None:
        cases = {
            "unknown": uuid.uuid4(),
            "deleted": stock_item(self.tenant, campus=self.campus, deleted_at=timezone.now()).pk,
            "inactive": stock_item(
                self.tenant, campus=self.campus, status=StockItemStatus.INACTIVE
            ).pk,
            "another campus": stock_item(self.tenant).pk,
        }
        for name, item_id in cases.items():
            with self.subTest(name):
                items = [*self.line_bodies([(self.pens, 1)]), {"item_id": item_id, "quantity": 1}]
                self.assert_says(
                    self.request_stock([], items=items), items__1__item_id=UNKNOWN_ITEM
                )
        self.assert_nothing_recorded()

    def test_the_campus_must_be_in_the_callers_scope_and_active(self) -> None:
        caller = UserFactory(tenant=self.tenant)
        staff_member(self.tenant, campus=self.campus, user_id=caller.pk)
        closed = campus(self.tenant, is_active=False)
        for place in (self.campus, closed):
            grant(caller, CREATE, scope=RecordScope.CAMPUS, scope_ref=place.pk)
        authenticate(self.client, caller)
        outside = stock_item(self.tenant)
        in_closed = stock_item(self.tenant, campus=closed)

        cases = (
            (outside, outside.campus_id, UNKNOWN_CAMPUS),
            (outside, uuid.uuid4(), UNKNOWN_CAMPUS),
            (in_closed, closed.pk, f"Campus '{closed.name}' is inactive."),
        )
        for item, campus_id, message in cases:
            with self.subTest(message, campus_id=campus_id):
                response = self.request_stock([(item, 1)], campus_id=campus_id)
                self.assert_says(response, campus_id=message)
        self.assert_nothing_recorded()
        self.assertEqual(self.request_stock([(self.pens, 1)]).status_code, 201)

    def test_malformed_fields_are_refused(self) -> None:
        pens = str(self.pens.pk)
        cases = (
            ({"items": []}, "items.non_field_errors"),
            ({"items": [{"item_id": pens, "quantity": "0"}]}, "items.0.quantity"),
            ({"items": [{"item_id": pens, "quantity": "-1"}]}, "items.0.quantity"),
            ({"items": [{"item_id": pens, "quantity": "1.005"}]}, "items.0.quantity"),
            ({"items": [{"item_id": "pens", "quantity": "1"}]}, "items.0.item_id"),
            ({"campus_id": "north"}, "campus_id"),
            ({"needed_by": "soon"}, "needed_by"),
            ({"purpose": "x" * 501}, "purpose"),
        )
        for body, field in cases:
            with self.subTest(field, **body):
                response = self.request_stock([(self.pens, 1)], **body)
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {field})
        self.assert_nothing_recorded()

    def test_a_request_has_no_edit_or_delete(self) -> None:
        url = f"{STOCK_REQUESTS_URL}/{self.make(requested_by_staff=self.staff).pk}"

        self.assertEqual(self.client.get(url).status_code, 200)
        for method in ("patch", "put", "delete"):
            with self.subTest(method):
                self.assertEqual(getattr(self.client, method)(url).status_code, 405)


class DecisionTests(StockRequestTestCase):
    keys = (VIEW, CREATE, FULFIL, APPROVE)

    def test_approval_is_recorded_and_moves_nothing(self) -> None:
        for required in (True, False):
            with self.subTest(required=required):
                self.require_approval(required)
                row = self.make()

                data = self.assert_ok(self.change_request(row, "approve"), "approved")

                self.assertEqual(data["decided_by"], str(self.user.pk))
                self.assertIsNotNone(data["decided_at"])
                self.assertEqual(self.stored_request(row).status, "approved")
                self.assertEqual(self.balances(), (10, 5))
                entry = self.audit_entry("approve", row)
                self.assertEqual(
                    (entry.before["status"], entry.after["status"]), ("submitted", "approved")
                )

    def test_reject_needs_a_note_and_closes_the_request(self) -> None:
        row = self.make()
        for body in ({}, {"decision_note": " \n"}):
            with self.subTest(body):
                response = self.change_request(row, "reject", **body)
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {"decision_note"})
        self.assert_untouched(row)

        response = self.change_request(row, "reject", decision_note="Use last term's")

        data = self.assert_ok(response, "rejected")
        self.assertEqual(data["decision_note"], "Use last term's")
        self.assertEqual(data["decided_by"], str(self.user.pk))
        self.assertEqual(self.audit_entry("reject", row).after["status"], "rejected")
        self.assert_says(
            self.issue(row, [(self.pens, 1)]), status="This request is already rejected."
        )
        self.assertEqual(self.balances(), (10, 5))

    def test_requester_cannot_approve_own_request(self) -> None:
        self.require_approval()
        row = self.make(requested_by_staff=self.staff)

        for action, body in (("approve", {}), ("reject", {"decision_note": "No"})):
            with self.subTest(action):
                self.assert_says(
                    self.change_request(row, action, **body),
                    decided_by="The requester cannot decide their own request.",
                )
        self.assert_untouched(row)

    def test_only_a_submitted_request_can_be_decided(self) -> None:
        cases = {
            "approved": "approved",
            "rejected": "rejected",
            "partially_issued": "partially issued",
            "issued": "issued",
            "canceled": "canceled",
        }
        for status, label in cases.items():
            row = self.make(status=status)
            for action, body in (("approve", {}), ("reject", {"decision_note": "No"})):
                with self.subTest(status, action=action):
                    self.assert_says(
                        self.change_request(row, action, **body),
                        status=f"This request is already {label}.",
                    )
                    self.assertEqual(self.stored_request(row).status, status)

    def test_requester_can_cancel_only_before_first_issue(self) -> None:
        for status in ("submitted", "approved"):
            with self.subTest(status):
                row = self.make(requested_by_staff=self.staff, status=status)
                self.assert_ok(self.change_request(row, "cancel"), "canceled")
                self.assertEqual(self.stored_request(row).status, "canceled")
                self.assertEqual(self.audit_entry("cancel", row).before["status"], status)
                self.assert_says(
                    self.issue(row, [(self.pens, 1)]), status="This request is already canceled."
                )

        row = self.make(requested_by_staff=self.staff)
        handed_over = "Items of this request were already issued."
        for quantity, status in ((1, "partially_issued"), (3, "issued")):
            with self.subTest(status):
                self.assert_ok(self.issue(row, [(self.pens, quantity)]), status)
                self.assert_says(self.change_request(row, "cancel"), status=handed_over)
                self.assertEqual(self.stored_request(row).status, status)

    def test_a_closed_request_cannot_be_canceled(self) -> None:
        for status in ("rejected", "canceled"):
            with self.subTest(status):
                row = self.make(requested_by_staff=self.staff, status=status)
                self.assert_says(
                    self.change_request(row, "cancel"), status=f"This request is already {status}."
                )


class StockRequestCampusTests(StockRequestTestCase):
    def test_a_campus_with_a_stock_request_cannot_be_deleted(self) -> None:
        # The item and the requester belong to other campuses, so only the request is in the way.
        for status in ("submitted", "issued", "canceled"):
            with self.subTest(status):
                place = campus(self.tenant)
                self.make(campus=place, requested_by_staff=self.staff, status=status)
                self.assert_campus_kept(place, by="stock requests")


class IssueTests(StockRequestTestCase):
    keys = (VIEW, CREATE, FULFIL, APPROVE)

    def test_issue_goes_straight_through_when_approval_is_off(self) -> None:
        self.require_approval(False)
        row = self.make([(self.pens, 4), (self.chalk, 2)])

        data = self.assert_ok(self.issue(row, [(self.pens, 4), (self.chalk, 2)]), "issued")

        self.assertIsNone(data["decided_by"])
        self.assertEqual(
            {line["item_name"]: line["issued_quantity"] for line in data["items"]},
            {"Pens": "4.00", "Chalk": "2.00"},
        )
        self.assertEqual(self.balances(), (6, 3))
        movements = [self.movements_of(item)[1] for item in (self.pens, self.chalk)]
        for movement in movements:
            self.assertEqual(movement.movement_type, "issue_out")
            self.assertEqual(movement.issued_to_staff_id, row.requested_by_staff_id)
            self.assertEqual(movement.reference, str(row.pk))
            self.assertEqual(movement.created_by, self.user.pk)
        entry = self.audit_entry("issue", row)
        self.assertEqual((entry.before["status"], entry.after["status"]), ("submitted", "issued"))
        self.assertEqual(
            set(entry.after["movement_ids"]), {str(movement.pk) for movement in movements}
        )

    def test_issue_refused_before_approval_when_approval_is_on(self) -> None:
        self.require_approval()
        row = self.make()

        self.assert_says(self.issue(row, [(self.pens, 4)]), status=WAITING)
        self.assert_untouched(row)

        self.assert_ok(self.change_request(row, "approve"), "approved")
        self.assert_ok(self.issue(row, [(self.pens, 4)]), "issued")

    def test_changing_the_setting_does_not_strand_open_requests(self) -> None:
        self.require_approval()
        waiting = self.make()
        self.assert_says(self.issue(waiting, [(self.pens, 1)]), status=WAITING)

        self.require_approval(False)
        self.assert_ok(self.issue(waiting, [(self.pens, 1)]), "partially_issued")
        undecided = self.make()

        self.require_approval()
        # Begun without an approval, so it needs none to be finished.
        self.assert_ok(self.issue(waiting, [(self.pens, 3)]), "issued")
        self.assert_says(self.issue(undecided, [(self.pens, 1)]), status=WAITING)
        self.assert_ok(self.change_request(undecided, "approve"), "approved")
        self.assert_ok(self.issue(undecided, [(self.pens, 4)]), "issued")

    def test_partial_issue_then_remainder(self) -> None:
        row = self.make([(self.pens, 4), (self.chalk, 2)])

        self.assert_ok(self.issue(row, [(self.pens, "1.5")]), "partially_issued")
        self.assertEqual(self.issued(row), {self.pens.pk: Decimal("1.5"), self.chalk.pk: 0})
        self.assert_ok(self.issue(row, [(self.pens, "2.5")]), "partially_issued")
        self.assert_ok(self.issue(row, [(self.chalk, 2)]), "issued")

        self.assertEqual(self.issued(row), {self.pens.pk: 4, self.chalk.pk: 2})
        self.assertEqual(self.balances(), (6, 3))
        self.assert_says(
            self.issue(row, [(self.pens, 1)]), status="This request is already issued."
        )

    def test_cannot_issue_more_than_requested(self) -> None:
        row = self.make()
        self.assert_says(
            self.issue(row, [(self.pens, "4.01")]),
            items__0__quantity="Only 4.00 pcs left to issue.",
        )
        self.assert_untouched(row)
        self.assert_ok(self.issue(row, [(self.pens, 3)]), "partially_issued")

        self.assert_says(
            self.issue(row, [(self.pens, 2)]), items__0__quantity="Only 1.00 pcs left to issue."
        )
        self.assertEqual(self.issued(row), {self.pens.pk: 3})
        self.assertEqual(self.balances(), (7, 5))

    def test_an_issue_names_each_requested_item_once(self) -> None:
        row = self.make()
        cases = (
            ([(self.pens, 1), (self.chalk, 1)], "This item is not on the request."),
            ([(self.pens, 1), (self.pens, 1)], LISTED_TWICE),
        )
        for lines, message in cases:
            with self.subTest(message):
                self.assert_says(self.issue(row, lines), items__1__item_id=message)
        self.assert_untouched(row)

    def test_one_short_line_rolls_back_every_line(self) -> None:
        # Each item is the short one once, so in one case the other line is posted first.
        cases = (
            ([(self.pens, 4), (self.chalk, 6)], 1, "Only 5.00 pcs in stock."),
            ([(self.pens, 11), (self.chalk, 2)], 0, "Only 10.00 pcs in stock."),
        )
        for lines, index, message in cases:
            with self.subTest(message):
                row = self.make(lines)
                self.assert_says(self.issue(row, lines), **{f"items__{index}__quantity": message})
                self.assert_untouched(row)
                counts = [len(self.movements_of(item)) for item in (self.pens, self.chalk)]
                self.assertEqual(counts, [1, 1])

    def test_a_requester_who_left_receives_nothing(self) -> None:
        for status in EXITED_EMPLOYMENT_STATUSES:
            with self.subTest(status):
                leaver = staff_member(self.tenant, campus=self.campus, employment_status=status)
                row = self.make(requested_by_staff=leaver)
                self.assert_says(
                    self.issue(row, [(self.pens, 1)]),
                    issued_to_staff_id="This staff member has left the school.",
                )
                self.assert_untouched(row)

    def test_a_retry_with_the_same_key_issues_once(self) -> None:
        row = self.make([(self.pens, 4), (self.chalk, 2)])
        lines = [(self.pens, 4), (self.chalk, 2)]

        first = self.issue(row, lines, key="retry-1")
        # The request is closed by now, and the lines may come back in another order.
        second = self.issue(row, lines[::-1], key="retry-1")

        self.assert_ok(first, "issued")
        self.assert_ok(second, "issued")
        self.assertEqual(first.json()["data"], second.json()["data"])
        self.assertEqual(self.balances(), (6, 3))
        self.audit_entry("issue", row)  # Raises if the retry was audited too.

    def test_a_second_keeper_who_saw_the_old_request_is_refused(self) -> None:
        # The two quantities fit the request together, so no other rule refuses the second.
        row = self.make([(self.pens, 10)])
        seen = self.assert_ok(self.retrieve(row), "submitted")["updated_at"]
        first = self.issue(row, [(self.pens, 5)], key="keeper-a", seen=seen)
        after = self.assert_ok(first, "partially_issued")["updated_at"]

        refused = self.issue(row, [(self.pens, 5)], key="keeper-b", seen=seen)

        self.assertEqual(refused.status_code, 409, refused.content)
        self.assertEqual(refused.json()["error"]["code"], "conflict")
        self.assertEqual(self.issued(row), {self.pens.pk: 5})
        self.assertEqual(self.balances(), (5, 5))
        self.audit_entry("issue", row)  # Raises if the refused issue was audited too.
        # The version each answer returns is the one the next issue needs.
        self.assert_ok(self.issue(row, [(self.pens, 5)], key="keeper-b", seen=after), "issued")

    def test_a_retry_that_names_the_old_version_gets_its_first_answer(self) -> None:
        row = self.make()
        seen = self.version(row)
        first = self.issue(row, [(self.pens, 2)], key="retry-1", seen=seen)

        second = self.issue(row, [(self.pens, 2)], key="retry-1", seen=seen)

        self.assert_ok(second, "partially_issued")
        self.assertEqual(first.json()["data"], second.json()["data"])
        self.assertEqual(self.issued(row), {self.pens.pk: 2})
        self.assertEqual(self.balances(), (8, 5))

    def test_an_issue_must_name_the_version_seen(self) -> None:
        row = self.make()

        response = self.send(
            f"{STOCK_REQUESTS_URL}/{row.pk}:issue", {"items": self.line_bodies([(self.pens, 1)])}
        )

        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(self.field_errors(response), {"updated_at"})
        self.assert_untouched(row)

    def test_a_key_used_for_another_issue_is_refused(self) -> None:
        row, other = self.make([(self.pens, 4), (self.chalk, 2)]), self.make([(self.chalk, 1)])
        self.assert_ok(self.issue(row, [(self.pens, 1)], key="retry-1"), "partially_issued")

        cases = {
            "another quantity": (row, [(self.pens, 2)]),
            "another item": (row, [(self.chalk, 1)]),
            "a further item": (row, [(self.pens, 1), (self.chalk, 1)]),
            "another request": (other, [(self.chalk, 1)]),
        }
        for name, (target, lines) in cases.items():
            with self.subTest(name):
                self.assert_key_reused(self.issue(target, lines, key="retry-1"))
        self.assertEqual(self.issued(row), {self.pens.pk: 1, self.chalk.pk: 0})
        self.assertEqual(self.balances(), (9, 5))
        self.assert_ok(self.issue(other, [(self.chalk, 1)], key="retry-2"), "issued")

    def test_a_key_held_by_another_movement_is_refused(self) -> None:
        row = self.make([(self.pens, 4)])
        self.post(self.chalk, "issue_out", 1, request_key="other-item")
        self.post(self.pens, "return_in", 1, request_key="other-type")

        for key in ("other-item", "other-type"):
            with self.subTest(key):
                self.assert_key_reused(self.issue(row, [(self.pens, 4)], key=key))

        self.assertEqual(self.issued(row), {self.pens.pk: 0})
        self.assertEqual(self.balances(), (11, 4))
        self.assert_ok(self.issue(row, [(self.pens, 4)], key="new"), "issued")

    def test_an_issue_needs_a_key_and_well_formed_lines(self) -> None:
        row = self.make()
        url = f"{STOCK_REQUESTS_URL}/{row.pk}:issue"
        lines = {"items": self.line_bodies([(self.pens, 1)])}
        for headers in ({}, {"HTTP_IDEMPOTENCY_KEY": " "}, {"HTTP_IDEMPOTENCY_KEY": "k" * 65}):
            with self.subTest(headers):
                response = self.client.post(url, lines, format="json", **headers)
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {"idempotency_key"})

        cases = (([], "items.non_field_errors"), ([(self.pens, 0)], "items.0.quantity"))
        for sent, field in cases:
            with self.subTest(field):
                response = self.issue(row, sent)
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {field})
        self.assert_untouched(row)


class StockRequestListTests(StockRequestTestCase):
    keys = (VIEW, FULFIL)

    def test_the_list_filters_and_sorts(self) -> None:
        soon, later = datetime.date(2027, 1, 5), datetime.date(2027, 2, 5)
        first = self.make(needed_by=later)
        far_item = stock_item(self.tenant, quantity=5)
        second = self.make([(far_item, 1)], needed_by=soon, status="approved")

        newest_first = [str(second.pk), str(first.pk)]
        self.assertEqual(self.ids(), newest_first)
        self.assertEqual(self.ids(ordering="created_at"), newest_first[::-1])
        self.assertEqual(self.ids(ordering="needed_by"), newest_first)
        self.assertEqual(self.ids(ordering="-needed_by"), newest_first[::-1])
        cases = (
            ({"status": "submitted"}, first),
            ({"status": "approved"}, second),
            ({"campus_id": str(self.campus.pk)}, first),
            ({"campus_id": str(far_item.campus_id)}, second),
        )
        for params, expected in cases:
            with self.subTest(params):
                self.assertEqual(self.ids(**params), [str(expected.pk)])

    def list_query_count(self, rows: int) -> int:
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(len(self.ids()), rows)
        return len(queries)

    def test_list_query_count_is_constant(self) -> None:
        self.make()
        self.list_query_count(1)  # Fills the permission and feature caches.
        one = self.list_query_count(1)
        for _ in range(3):
            stock_request(
                self.tenant,
                lines=[(stock_item(self.tenant), 1), (stock_item(self.tenant), 1)],
                campus=campus(self.tenant),
            )

        self.assertEqual(self.list_query_count(4), one)


class StockCatalogTests(StockRequestTestCase):
    keys = (VIEW,)

    def test_catalog_hides_quantity_and_cost(self) -> None:
        stock_item(
            self.tenant, name="Glue", sku="GL-1", campus=self.campus, quantity=3, unit_cost=20
        )

        response = self.client.get(STOCK_CATALOG_URL, {"search": "Glue"})

        self.assertEqual(self.names(response), ["Glue"])
        (row,) = response.json()["data"]
        self.assertEqual(set(row), {"id", "name", "unit", "campus_id"})
        # Nor does a search confirm a SKU the response leaves out.
        self.assertEqual(self.catalog(search="GL-1"), [])

    def test_catalog_lists_only_items_that_can_be_requested(self) -> None:
        stock_item(self.tenant, name="Old", campus=self.campus, status=StockItemStatus.INACTIVE)
        stock_item(self.tenant, name="Gone", campus=self.campus, deleted_at=timezone.now())
        stock_item(self.tenant, name="Empty", campus=self.campus)

        closed = campus(self.tenant, is_active=False)
        stock_item(self.tenant, name="Closed", campus=closed)

        self.assertEqual(self.catalog(), ["Chalk", "Empty", "Pens"])
        with tenant_context(self.tenant.id):
            closed.is_active = True
            closed.save()
        self.assertEqual(self.catalog(), ["Chalk", "Closed", "Empty", "Pens"])

    def test_catalog_filters_and_searches(self) -> None:
        far = stock_item(self.tenant, name="اردو")

        self.assertEqual(self.catalog(campus_id=str(far.campus_id)), ["اردو"])
        self.assertEqual(self.catalog(campus_id=str(self.campus.pk)), ["Chalk", "Pens"])
        self.assertEqual(self.catalog(search="اردو"), ["اردو"])
        self.assertEqual(self.catalog(search="pen"), ["Pens"])

    def test_catalog_keeps_to_the_campus_of_the_view_key(self) -> None:
        stock_item(self.tenant, name="Far")
        caller = UserFactory(tenant=self.tenant)
        grant(caller, VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        self.assertEqual(self.catalog(), ["Chalk", "Far", "Pens"])

        authenticate(self.client, caller)
        self.assertEqual(self.catalog(), ["Chalk", "Pens"])


class RequestCampusTests(StockRequestTestCase):
    """The catalog and a new request agree: the caller's own campus plus the role's."""

    def setUp(self) -> None:
        super().setUp()
        self.far = stock_item(self.tenant, name="Far", quantity=5)
        self.caller = UserFactory(tenant=self.tenant)
        authenticate(self.client, self.caller)

    def allow_at(self, campus_id: uuid.UUID, *keys: str) -> None:
        grant(self.caller, *keys, scope=RecordScope.CAMPUS, scope_ref=campus_id)

    def employ(self, **fields) -> None:
        staff_member(self.tenant, **({"campus": self.campus, "user_id": self.caller.pk} | fields))

    def campuses(self) -> list[str]:
        """The ids of the campuses offered; no row says more than an id and a name."""
        response = self.client.get(STOCK_CATALOG_CAMPUSES_URL)
        self.assertEqual(response.status_code, 200, response.content)
        rows = response.json()["data"]
        for row in rows:
            self.assertEqual(set(row), {"id", "name"})
        return [row["id"] for row in rows]

    def request_at(self, item):
        return self.request_stock([(item, 1)], campus_id=item.campus_id)

    def assert_requested(self, item) -> None:
        response = self.request_at(item)
        self.assertEqual(response.status_code, 201, response.content)

    def assert_refused_at(self, item, message: str = UNKNOWN_CAMPUS) -> None:
        before = self.row_counts()
        self.assert_says(self.request_at(item), campus_id=message)
        self.assertEqual(self.row_counts(), before)

    def test_a_role_that_reaches_no_campus_can_request_at_the_own_one(self) -> None:
        for scope in (RecordScope.OWN, RecordScope.ASSIGNED):
            with self.subTest(scope):
                self.caller = UserFactory(tenant=self.tenant)
                authenticate(self.client, self.caller)
                grant(self.caller, VIEW, CREATE, scope=scope)
                self.employ()

                self.assertEqual(self.catalog(), ["Chalk", "Pens"])
                self.assertEqual(self.catalog(campus_id=str(self.far.campus_id)), [])
                self.assert_requested(self.pens)
                self.assert_refused_at(self.far)

    def test_a_role_on_another_campus_adds_to_the_own_one(self) -> None:
        third = stock_item(self.tenant, name="Third")
        self.allow_at(self.far.campus_id, VIEW, CREATE)
        self.employ()

        self.assertEqual(self.catalog(), ["Chalk", "Far", "Pens"])
        self.assert_requested(self.pens)
        self.assert_requested(self.far)
        self.assert_refused_at(third)

    def test_a_teacher_is_offered_only_the_campus_they_work_at(self) -> None:
        grant_default_role(self.caller, "teacher", scope=RecordScope.ASSIGNED)
        self.employ()

        self.assertEqual(self.campuses(), [str(self.campus.pk)])

    def test_the_offered_campuses_are_the_ones_a_request_accepts(self) -> None:
        """The role's campus and the own one, by the create key and not the view key's reach."""
        seen_only = campus(self.tenant)
        self.allow_at(self.far.campus_id, VIEW, CREATE)
        self.allow_at(seen_only.pk, VIEW)
        self.employ()

        self.assertEqual(set(self.campuses()), {str(self.campus.pk), str(self.far.campus_id)})

    def test_an_inactive_campus_is_not_offered(self) -> None:
        grant(self.caller, VIEW, CREATE, scope=RecordScope.OWN)
        self.employ(campus=campus(self.tenant, is_active=False))

        self.assertEqual(self.campuses(), [])

    def test_no_staff_record_is_offered_no_campus(self) -> None:
        grant(self.caller, VIEW, CREATE, scope=RecordScope.OWN)

        self.assertEqual(self.campuses(), [])

    def test_the_catalog_follows_the_view_key_and_a_request_the_create_key(self) -> None:
        self.allow_at(self.far.campus_id, VIEW)
        grant(self.caller, CREATE, scope=RecordScope.OWN)
        self.employ()

        self.assertEqual(self.catalog(), ["Chalk", "Far", "Pens"])
        self.assert_refused_at(self.far)
        self.assert_requested(self.pens)

    def test_a_deleted_staff_record_adds_no_campus(self) -> None:
        self.allow_at(self.far.campus_id, VIEW, CREATE)
        self.employ(deleted_at=timezone.now())
        self.assertEqual(self.catalog(), ["Far"])

        # A second, live record elsewhere: the deleted one still adds nothing.
        self.employ(campus=campus(self.tenant))
        self.assertEqual(self.catalog(), ["Far"])
        self.assert_refused_at(self.pens)
        self.assert_requested(self.far)

    def test_an_inactive_own_campus_is_refused(self) -> None:
        closed = campus(self.tenant, is_active=False)
        grant(self.caller, VIEW, CREATE, scope=RecordScope.OWN)
        self.employ(campus=closed)

        item = stock_item(self.tenant, campus=closed)
        self.assert_refused_at(item, f"Campus '{closed.name}' is inactive.")


class StockRequestNoticeTests(StockRequestTestCase):
    keys = (VIEW, CREATE, FULFIL, APPROVE)

    def setUp(self) -> None:
        super().setUp()
        self.keeper, self.approver, self.requester = UserFactory.create_batch(3, tenant=self.tenant)
        for user, key in ((self.keeper, FULFIL), (self.approver, APPROVE)):
            grant(user, key, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
            elsewhere = UserFactory(tenant=self.tenant)
            grant(elsewhere, key, scope=RecordScope.CAMPUS, scope_ref=campus(self.tenant).pk)
        self.requester_staff = staff_member(
            self.tenant, campus=self.campus, first_name="Sana", user_id=self.requester.pk
        )

    def notices(self, event: str) -> list[Notification]:
        key = f"inventory.stock-request-{event}"
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key=key))

    def recipients(self, event: str) -> set[uuid.UUID]:
        return {notice.user_id for notice in self.notices(event)}

    def test_a_new_request_tells_whoever_acts_next_but_not_the_requester(self) -> None:
        cases = (
            (True, "submitted", self.approver, "to-issue"),
            (False, "to-issue", self.keeper, "submitted"),
        )
        for required, event, recipient, other_event in cases:
            with self.subTest(event):
                self.require_approval(required)
                before = len(self.notices(other_event))
                response = self.request_stock([(self.pens, 1), (self.chalk, 1)])
                self.assertEqual(response.status_code, 201, response.content)

                (notice,) = self.notices(event)
                self.assertEqual((notice.user_id, notice.category), (recipient.pk, "inventory"))
                self.assertEqual(str(notice.source_id), response.json()["data"]["id"])
                self.assertIn(self.campus.name, notice.body)
                self.assertIn("Items: 2.", notice.body)
                self.assertEqual(len(self.notices(other_event)), before)

    def test_an_approval_tells_the_requester_and_the_store(self) -> None:
        row = self.make(requested_by_staff=self.requester_staff)

        self.assert_ok(self.change_request(row, "approve"), "approved")

        (decision,) = self.notices("decision")
        self.assertEqual(decision.user_id, self.requester.pk)
        self.assertIn("approved", decision.body)
        self.assertEqual(self.recipients("to-issue"), {self.keeper.pk, self.user.pk})

    def test_requester_is_notified_on_issue_and_rejection(self) -> None:
        rejected = self.make(requested_by_staff=self.requester_staff)
        self.assert_ok(
            self.change_request(rejected, "reject", decision_note="No budget"), "rejected"
        )
        (notice,) = self.notices("decision")
        self.assertEqual((notice.user_id, notice.source_id), (self.requester.pk, rejected.pk))
        self.assertIn("rejected", notice.body)
        self.assertEqual(self.notices("to-issue"), [])

        issued = self.make(requested_by_staff=self.requester_staff)
        self.assert_ok(self.issue(issued, [(self.pens, 1)], key="first"), "partially_issued")
        (notice,) = self.notices("issued")
        self.assertEqual((notice.user_id, notice.source_id), (self.requester.pk, issued.pk))
        self.assertIn("partially issued", notice.body)

        # A retry tells nobody again; the remainder does.
        self.assert_ok(self.issue(issued, [(self.pens, 1)], key="first"), "partially_issued")
        self.assertEqual(len(self.notices("issued")), 1)
        self.assert_ok(self.issue(issued, [(self.pens, 3)]), "issued")
        self.assertEqual(len(self.notices("issued")), 2)

    def test_notices_name_no_person(self) -> None:
        authenticate(self.client, self.requester)
        self.allow(CREATE, user=self.requester)
        self.require_approval()
        self.assertEqual(self.request_stock([(self.pens, 1)]).status_code, 201)
        with tenant_context(self.tenant.id):
            row = StockRequest.objects.get()
        authenticate(self.client, self.user)
        self.assert_ok(self.change_request(row, "approve"), "approved")
        self.assert_ok(self.issue(row, [(self.pens, 1)]), "issued")

        for event in ("submitted", "to-issue", "decision", "issued"):
            with self.subTest(event):
                notices = self.notices(event)
                self.assertTrue(notices)
                for notice in notices:
                    self.assertNotIn("Sana", notice.title + notice.body)

    def test_a_requester_without_an_account_is_no_error(self) -> None:
        row = self.make()

        with self.assertNoLogs(SERVICES, "ERROR"):  # A failed notice is only logged.
            self.assert_ok(self.issue(row, [(self.pens, 4)]), "issued")

        self.assertEqual(self.notices("issued"), [])

    def test_a_failed_notice_undoes_nothing(self) -> None:
        def fail_in_the_database(*args, **kwargs) -> None:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1/0")  # Breaks the transaction, unlike a plain exception.

        row = self.make(requested_by_staff=self.requester_staff)
        with mock.patch(f"{SERVICES}.notify", side_effect=fail_in_the_database) as notify:
            requested = self.request_stock([(self.pens, 1)])
            issued = self.issue(row, [(self.pens, 4)])

        self.assertEqual(notify.call_count, 2)
        self.assertEqual(requested.status_code, 201, requested.content)
        self.assert_ok(issued, "issued")
        self.assertEqual(self.row_counts(), (2, 2))
        self.assertEqual(self.stored_request(row).status, "issued")
        self.assertEqual(self.balances(), (6, 5))
