"""`:submit`, `:approve`, `:reject`, `:order` and `:cancel` of a purchase order."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal
from unittest import mock
from zoneinfo import ZoneInfo

from django.db import connection
from django.db.models import Model
from django.utils import timezone

from apps.inventory_assets.models import (
    PurchaseOrder,
    StockItemStatus,
    Supplier,
    SupplierStatus,
)
from apps.inventory_assets.models import PurchaseOrderStatus as Status
from apps.inventory_assets.purchase_orders.services import approval
from apps.inventory_assets.purchase_orders.tests.base import (
    APPROVE,
    CREATE,
    UNKNOWN_CATEGORY,
    UNKNOWN_EXPENSE_CATEGORY,
    UNKNOWN_ITEM,
    UNKNOWN_SUPPLIER,
    UPDATE,
    VIEW,
    PurchaseOrderTestCase,
)
from apps.inventory_assets.tests.factories import (
    UserFactory,
    authenticate,
    campus,
    configure_inventory,
    expense_category,
    grant,
    purchase_order,
    store_inventory,
)
from core.notifications.models import Notification
from core.rbac.models import RecordScope, Role
from core.tenancy.context import tenant_context

SERVICE = "apps.inventory_assets.purchase_orders.services.approval"

BODIES = {"reject": {"decision_note": "Too many"}, "cancel": {"cancel_reason": "Not needed"}}


class ApprovalTestCase(PurchaseOrderTestCase):
    """``self.user`` holds every key; ``self.approver`` views and approves on every campus."""

    keys = (VIEW, CREATE, UPDATE, APPROVE)

    def setUp(self) -> None:
        super().setUp()
        self.approver = UserFactory(tenant=self.tenant)
        self.approver_role = grant(self.approver, VIEW, APPROVE)

    def make(self, status: Status = Status.DRAFT, total: str = "25.00", **fields) -> PurchaseOrder:
        place = {"supplier": self.supplier, "campus": self.campus}
        lines = [{"stock_item": self.paper, "quantity": 1, "unit_price": total}]
        return purchase_order(self.tenant, status=status, lines=lines, **(place | fields))

    def act(self, row: PurchaseOrder, action: str, *, user=None, **body):
        """The response to ``action`` with a valid body, sent by ``user`` or ``self.user``."""
        authenticate(self.client, user or self.user)
        response = self.change_order(row, action, **(BODIES.get(action, {}) | body))
        authenticate(self.client, self.user)
        return response

    def acted(self, row: PurchaseOrder, action: str, *, user=None, **body) -> dict:
        response = self.act(row, action, user=user, **body)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def tier(self, *roles: Role, up_to: str | None = None) -> dict:
        return {"up_to": up_to, "role_ids": [str(role.pk) for role in roles]}

    def notices(self, event: str) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key=f"inventory.po-{event}"))

    def told(self, event: str) -> set[uuid.UUID]:
        return {notice.user_id for notice in self.notices(event)}


class SubmitTests(ApprovalTestCase):
    def test_a_submitted_order_waits_for_approval(self) -> None:
        row = self.make(decision_note="Too many")

        data = self.acted(row, "submit")

        stored = self.stored_order(row)
        self.assertEqual(data["status"], "pending_approval")
        self.assertEqual(len(data["lines"]), 1)
        self.assertEqual(stored.status, Status.PENDING_APPROVAL)
        self.assertEqual(stored.submitted_by, self.user.pk)
        self.assertIsNotNone(stored.submitted_at)
        self.assertEqual(stored.updated_by, self.user.pk)
        self.assertEqual(stored.decision_note, "")
        self.assertIs(stored.auto_approved, False)
        entry = self.audit_entry("submit", row)
        changed = {"status", "submitted_by", "submitted_at", "decision_note"}
        self.assertEqual((set(entry.before), set(entry.after)), (changed, changed))
        self.assertEqual((entry.before["status"], entry.after["status"]), ("draft", data["status"]))

    def test_total_at_the_limit_is_auto_approved_and_one_paisa_over_is_not(self) -> None:
        # Unusable tiers show that an order within the limit never reads them.
        configure_inventory(self.tenant, po_auto_approve_limit="100.00", po_approval_tiers="x")
        at, over = self.make(total="100.00"), self.make(total="100.01")

        self.assertEqual(self.acted(at, "submit")["status"], "approved")
        self.assert_says(self.act(over, "submit"), approval_tier=approval.TIERS_MALFORMED)

        stored = self.stored_order(at)
        self.assertIs(stored.auto_approved, True)
        self.assertIsNotNone(stored.approved_at)
        self.assertEqual((stored.approved_by, stored.approval_tier), (None, None))
        self.assertEqual(stored.submitted_by, self.user.pk)
        self.assertEqual(self.stored_order(over).status, Status.DRAFT)
        configure_inventory(self.tenant, po_approval_tiers=[])
        self.assertEqual(self.acted(over, "submit")["status"], "pending_approval")

    def test_default_limit_zero_always_needs_approval(self) -> None:
        for name, stored in (("default", {}), ("malformed", {"po_auto_approve_limit": "lots"})):
            configure_inventory(self.tenant, **stored)
            for total in ("0.00", "0.01"):
                with self.subTest(name, total=total):
                    data = self.acted(self.make(total=total), "submit")
                    self.assertEqual(data["status"], "pending_approval")

    def test_order_needs_at_least_one_line_to_submit(self) -> None:
        configure_inventory(self.tenant, po_auto_approve_limit="100.00")
        row = purchase_order(self.tenant, supplier=self.supplier, campus=self.campus, lines=[])

        self.assert_says(self.act(row, "submit"), lines=approval.NO_LINES)

        self.assertEqual(self.stored_order(row).status, Status.DRAFT)
        self.assertEqual(self.acted(self.make(), "submit")["status"], "approved")

    def test_submit_checks_the_order_again(self) -> None:
        category = expense_category(self.tenant)
        laptop = {"asset_category": self.laptops, "description": "Laptop", "quantity": 1}
        row = purchase_order(
            self.tenant,
            supplier=self.supplier,
            campus=self.campus,
            expense_category=category,
            lines=[{"stock_item": self.paper}, laptop],
        )
        inactive_campus = f"Campus '{self.campus.name}' is inactive."
        gone = {"deleted_at": timezone.now()}
        cases: tuple[tuple[Model, dict, dict], ...] = (
            (self.supplier, {"status": SupplierStatus.INACTIVE}, {"supplier_id": UNKNOWN_SUPPLIER}),
            (self.campus, {"is_active": False}, {"campus_id": inactive_campus}),
            (category, {"is_active": False}, {"expense_category_id": UNKNOWN_EXPENSE_CATEGORY}),
            (
                self.paper,
                {"status": StockItemStatus.INACTIVE},
                {"lines__0__stock_item_id": UNKNOWN_ITEM},
            ),
            (self.laptops, gone, {"lines__1__asset_category_id": UNKNOWN_CATEGORY}),
        )

        def store(used: Model, change: dict) -> None:
            with tenant_context(self.tenant.id):
                type(used)._default_manager.filter(pk=used.pk).update(**change)

        for used, change, issues in cases:
            with self.subTest(issues):
                usable = {field: getattr(used, field) for field in change}
                store(used, change)
                self.assert_says(self.act(row, "submit"), **issues)
                self.assertEqual(self.stored_order(row).status, Status.DRAFT)
                store(used, usable)
        self.acted(row, "submit")

    def test_submit_is_refused_when_no_other_user_can_approve(self) -> None:
        with tenant_context(self.tenant.id):
            self.approver.user_roles.all().delete()
        creator = UserFactory(tenant=self.tenant)
        grant(creator, VIEW, APPROVE)
        row = self.make(created_by=creator.pk, decision_note="Too many")

        response = self.act(row, "submit")

        self.assert_says(response, approval_tier=approval.NOBODY_CAN_APPROVE)
        stored = self.stored_order(row)
        self.assertEqual((stored.status, stored.submitted_by), (Status.DRAFT, None))
        self.assertEqual(stored.decision_note, "Too many")
        self.assertEqual(self.notices("approval-request"), [])
        grant(UserFactory(tenant=self.tenant), APPROVE)
        self.acted(row, "submit")

    def test_an_approver_on_another_campus_does_not_count_and_is_not_told(self) -> None:
        with tenant_context(self.tenant.id):
            self.approver.user_roles.all().delete()
        there, here = UserFactory.create_batch(2, tenant=self.tenant)
        grant(there, VIEW, APPROVE, scope=RecordScope.CAMPUS, scope_ref=campus(self.tenant).pk)
        row = self.make()

        self.assert_says(self.act(row, "submit"), approval_tier=approval.NOBODY_CAN_APPROVE)

        grant(here, VIEW, APPROVE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        self.acted(row, "submit")
        self.assertEqual(self.told("approval-request"), {here.pk})


class TierTests(ApprovalTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.head = UserFactory(tenant=self.tenant)
        self.head_role = grant(self.head, VIEW, APPROVE)

    def use_tiers(self, *tiers: dict) -> None:
        configure_inventory(self.tenant, po_approval_tiers=list(tiers))

    def test_tier_is_chosen_by_total_and_kept_after_settings_change(self) -> None:
        low, high = self.tier(self.approver_role, up_to="100.00"), self.tier(self.head_role)
        self.use_tiers(low, high)
        rows = {}
        for total, expected in (("100.00", low), ("100.01", high)):
            with self.subTest(total):
                rows[total] = self.make(total=total)
                data = self.acted(rows[total], "submit")
                self.assertEqual(data["approval_tier"], expected)
                self.assertEqual(self.stored_order(rows[total]).approval_tier, expected)

        self.use_tiers(self.tier(self.head_role))

        self.assertEqual(self.stored_order(rows["100.00"]).approval_tier, low)
        refused = self.act(rows["100.00"], "approve", user=self.head)
        self.assert_says(refused, approved_by=approval.NOT_IN_TIER)
        self.acted(rows["100.00"], "approve", user=self.approver)

    def test_no_tiers_at_submission_lets_any_approver_decide_later(self) -> None:
        row = self.make()
        self.assertIsNone(self.acted(row, "submit")["approval_tier"])
        self.assertEqual(self.told("approval-request"), {self.approver.pk, self.head.pk})

        self.use_tiers(self.tier(self.head_role))

        self.acted(row, "approve", user=self.approver)

    def test_only_a_tier_role_may_approve(self) -> None:
        self.use_tiers(self.tier(self.head_role))
        row = self.make()
        self.acted(row, "submit")

        self.assertEqual(self.told("approval-request"), {self.head.pk})
        refused = self.act(row, "approve", user=self.approver)
        self.assert_says(refused, approved_by=approval.NOT_IN_TIER)
        self.assertEqual(self.stored_order(row).status, Status.PENDING_APPROVAL)
        self.assertEqual(self.acted(row, "approve", user=self.head)["status"], "approved")

    def test_a_tier_role_elsewhere_and_the_key_here_do_not_add_up(self) -> None:
        split, here = UserFactory.create_batch(2, tenant=self.tenant)
        other = campus(self.tenant)
        grant(split, VIEW, APPROVE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        elsewhere = grant(split, VIEW, APPROVE, scope=RecordScope.CAMPUS, scope_ref=other.pk)
        local = grant(here, VIEW, APPROVE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        self.use_tiers(self.tier(elsewhere, local))
        row = self.make()
        self.acted(row, "submit")

        self.assertEqual(self.told("approval-request"), {here.pk})
        refused = self.act(row, "approve", user=split)
        self.assert_says(refused, approved_by=approval.NOT_IN_TIER)
        self.acted(row, "approve", user=here)

    def test_submit_and_approve_are_refused_when_stored_tiers_are_malformed(self) -> None:
        draft, valid = self.make(), self.tier(self.approver_role)
        for name, stored in (
            ("not a list", {"up_to": None}),
            ("a bad role", [{"up_to": None, "role_ids": ["head"]}]),
            ("no limitless last tier", [self.tier(self.approver_role, up_to="100.00")]),
        ):
            with self.subTest("submit", stored=name):
                configure_inventory(self.tenant, po_approval_tiers=stored)
                refused = self.act(draft, "submit")
                self.assert_says(refused, approval_tier=approval.TIERS_MALFORMED)
                self.assertEqual(self.stored_order(draft).status, Status.DRAFT)
        with self.subTest("submit", stored="settings that are not an object"):
            store_inventory(self.tenant, [])
            refused = self.act(draft, "submit")
            self.assert_says(refused, approval_tier=approval.TIERS_MALFORMED)
            self.assertEqual(self.stored_order(draft).status, Status.DRAFT)
        store_inventory(self.tenant, {})
        for tier in ({}, [], {"up_to": "x", "role_ids": valid["role_ids"]}):
            with self.subTest("approve", tier=tier):
                row = self.make(Status.PENDING_APPROVAL, approval_tier=tier)
                refused = self.act(row, "approve", user=self.approver)
                self.assert_says(refused, approval_tier=approval.ORDER_TIER_MALFORMED)
                self.assertEqual(self.stored_order(row).status, Status.PENDING_APPROVAL)
                self.acted(row, "reject", user=self.approver)

        self.use_tiers(valid)
        self.acted(draft, "submit")
        self.acted(draft, "approve", user=self.approver)

    def test_submit_and_approve_are_refused_when_the_tier_has_no_live_role(self) -> None:
        self.use_tiers(self.tier(self.head_role))
        pending, draft = self.make(), self.make()
        self.acted(pending, "submit")
        Role.objects.filter(pk=self.head_role.pk).update(deleted_at=timezone.now())
        grant(self.head, VIEW, APPROVE)  # Still an approver, no longer through the tier's role.

        self.assert_says(self.act(draft, "submit"), approval_tier=approval.NOBODY_CAN_APPROVE)
        refused = self.act(pending, "approve", user=self.head)
        self.assert_says(refused, approved_by=approval.NOT_IN_TIER)

        # Rejecting is the way out.
        self.assertEqual(self.acted(pending, "reject", user=self.head)["status"], "draft")
        self.use_tiers(self.tier(self.approver_role))
        self.acted(pending, "submit")

    def test_the_approvers_are_found_in_one_query(self) -> None:
        for _ in range(3):
            grant(UserFactory(tenant=self.tenant), APPROVE)
        row = self.make(Status.PENDING_APPROVAL)

        with tenant_context(self.tenant.id), self.assertNumQueries(1):
            approvers = approval.eligible_approvers(row)

        self.assertEqual(len(approvers), 6)  # With self.user, self.approver and self.head.


class DecisionTests(ApprovalTestCase):
    def test_an_approval_is_stored_and_audited(self) -> None:
        row = self.make(Status.PENDING_APPROVAL)

        data = self.acted(row, "approve")

        stored = self.stored_order(row)
        self.assertEqual((data["status"], stored.status), ("approved", Status.APPROVED))
        self.assertEqual(stored.approved_by, self.user.pk)
        self.assertIsNotNone(stored.approved_at)
        self.assertIs(stored.auto_approved, False)
        self.assertEqual(stored.submitted_by, row.submitted_by)
        entry = self.audit_entry("approve", row)
        self.assertEqual(set(entry.after), {"status", "approved_by", "approved_at"})
        self.assertEqual(entry.before["status"], "pending_approval")

    def test_creator_and_submitter_cannot_approve(self) -> None:
        creator, submitter = UserFactory.create_batch(2, tenant=self.tenant)
        for user in (creator, submitter):
            grant(user, VIEW, APPROVE)
        people = {"created_by": creator.pk, "submitted_by": submitter.pk}
        row = self.make(Status.PENDING_APPROVAL, **people)

        for user in (creator, submitter):
            for action in ("approve", "reject"):
                with self.subTest(action, user=user.pk):
                    refused = self.act(row, action, user=user)
                    self.assert_says(refused, approved_by=approval.OWN_ORDER)
        self.assertEqual(self.stored_order(row).status, Status.PENDING_APPROVAL)
        self.acted(row, "approve", user=self.approver)

    def test_rejection_returns_to_draft_with_the_note(self) -> None:
        role = grant(UserFactory(tenant=self.tenant), APPROVE)  # Not a role of self.user.
        row = self.make(Status.PENDING_APPROVAL, approval_tier=self.tier(role))

        data = self.acted(row, "reject", decision_note="  Ask for a lower price ")

        self.assertEqual(data["status"], "draft")
        self.assertEqual(data["decision_note"], "Ask for a lower price")
        stored = self.stored_order(row)
        self.assertEqual(stored.status, Status.DRAFT)
        self.assertEqual(stored.decision_note, "Ask for a lower price")
        cleared = (stored.submitted_by, stored.submitted_at, stored.approval_tier)
        self.assertEqual(cleared, (None, None, None))
        entry = self.audit_entry("reject", row)
        self.assertEqual(entry.before["submitted_by"], str(row.submitted_by))
        self.assertEqual(entry.after["decision_note"], "Ask for a lower price")

        # The draft is edited and submitted again; the note is there until then.
        self.assertEqual(self.edited(row, notes="Cheaper")["decision_note"], stored.decision_note)
        self.assertEqual(self.acted(row, "submit")["decision_note"], "")
        self.assertEqual(self.acted(row, "approve", user=self.approver)["status"], "approved")

    def test_a_rejection_and_a_cancellation_need_a_reason(self) -> None:
        row = self.make(Status.PENDING_APPROVAL)
        for action, field in (("reject", "decision_note"), ("cancel", "cancel_reason")):
            for text in ("", "   ", "x" * 501, None):
                with self.subTest(action, text=text):
                    response = self.act(row, action, **{field: text})
                    self.assertEqual(response.status_code, 400, response.content)
                    self.assertEqual(self.field_errors(response), {field})
        self.assertEqual(self.stored_order(row).status, Status.PENDING_APPROVAL)
        self.acted(row, "reject", decision_note="x" * 500)
        self.acted(row, "cancel", cancel_reason="x" * 500)


class PlacingTests(ApprovalTestCase):
    def test_placing_an_order_dates_it_in_the_schools_time_zone(self) -> None:
        # 25 hours apart, so at any moment one of the two dates is not the server's.
        for zone in ("Pacific/Kiritimati", "Pacific/Niue"):
            with self.subTest(zone):
                self.tenant.timezone = zone
                self.tenant.save(update_fields=["timezone"])
                row = self.make(Status.APPROVED)

                data = self.acted(row, "order")

                stored = self.stored_order(row)
                self.assertEqual((data["status"], stored.status), ("ordered", Status.ORDERED))
                today = datetime.datetime.now(ZoneInfo(zone)).date()
                self.assertEqual(stored.order_date, today)
                self.assertIsNotNone(stored.ordered_at)
                entry = self.audit_entry("order", row)
                self.assertEqual(set(entry.after), {"status", "order_date", "ordered_at"})

    def test_an_order_entered_late_keeps_the_day_it_was_placed(self) -> None:
        today = self.tenant.local_date()
        two_days_ago = today - datetime.timedelta(days=2)
        for sent, expected in ((str(two_days_ago), two_days_ago), (str(today), today)):
            with self.subTest(sent):
                row = self.make(Status.APPROVED)

                data = self.acted(row, "order", order_date=sent)

                self.assertEqual(data["order_date"], sent)
                self.assertEqual(self.stored_order(row).order_date, expected)
                self.assertEqual(self.audit_entry("order", row).after["order_date"], sent)

    def test_an_order_cannot_be_placed_in_the_future(self) -> None:
        # The date is the school's: tomorrow there is refused, also where the server is behind.
        for zone in ("Pacific/Kiritimati", "Pacific/Niue"):
            with self.subTest(zone):
                self.tenant.timezone = zone
                self.tenant.save(update_fields=["timezone"])
                today = datetime.datetime.now(ZoneInfo(zone)).date()
                row = self.make(Status.APPROVED)

                refused = self.act(row, "order", order_date=str(today + datetime.timedelta(days=1)))

                self.assert_says(refused, order_date="This date is in the future.")
                stored = self.stored_order(row)
                self.assertEqual((stored.status, stored.order_date), (Status.APPROVED, None))
                self.acted(row, "order", order_date=str(today))

    def test_inactive_supplier_blocks_ordering(self) -> None:
        row = self.make(Status.APPROVED)
        with tenant_context(self.tenant.id):
            Supplier.objects.filter(pk=self.supplier.pk).update(status=SupplierStatus.INACTIVE)

        self.assert_says(self.act(row, "order"), supplier_id=UNKNOWN_SUPPLIER)

        self.assertEqual(self.stored_order(row).status, Status.APPROVED)
        with tenant_context(self.tenant.id):
            Supplier.objects.filter(pk=self.supplier.pk).update(status=SupplierStatus.ACTIVE)
        self.acted(row, "order")

    def test_canceling_keeps_the_submission_and_approval(self) -> None:
        kept = ("submitted_by", "submitted_at", "approved_by", "approved_at", "order_date")
        for status in (Status.DRAFT, Status.PENDING_APPROVAL, Status.APPROVED, Status.ORDERED):
            with self.subTest(status):
                row = self.make(status)
                before = self.stored_order(row)

                data = self.acted(row, "cancel", cancel_reason="Changed plans")

                stored = self.stored_order(row)
                self.assertEqual((data["status"], stored.status), ("canceled", Status.CANCELED))
                self.assertEqual(stored.cancel_reason, "Changed plans")
                for field in kept:
                    self.assertEqual(getattr(stored, field), getattr(before, field), field)
                entry = self.audit_entry("cancel", row)
                self.assertEqual(entry.before, {"status": status.value, "cancel_reason": ""})

    def test_cancel_refused_after_first_receipt(self) -> None:
        for status in (Status.PARTIALLY_RECEIVED, Status.RECEIVED, Status.CLOSED_SHORT):
            with self.subTest(status):
                row = self.make(status)
                self.assert_says(self.act(row, "cancel"), status=approval.NOT_CANCELABLE)
                self.assertEqual(self.stored_order(row).status, status)
        self.acted(self.make(Status.ORDERED), "cancel")

    def test_each_action_is_refused_from_every_other_status(self) -> None:
        allowed = {
            "submit": ({Status.DRAFT}, approval.SUBMIT_NOT_DRAFT),
            "approve": ({Status.PENDING_APPROVAL}, approval.NOT_PENDING),
            "reject": ({Status.PENDING_APPROVAL}, approval.NOT_PENDING),
            "order": ({Status.APPROVED}, approval.NOT_APPROVED),
            "cancel": (set(approval.CANCELABLE), approval.NOT_CANCELABLE),
        }
        for action, (statuses, refusal) in allowed.items():
            for status in Status:
                with self.subTest(action, status=status):
                    row = self.make(status)
                    if status in statuses:
                        self.acted(row, action)
                        continue
                    self.assert_says(self.act(row, action), status=refusal)
                    self.assertEqual(self.stored_order(row).updated_at, row.updated_at)

    def test_an_auto_approved_order_is_not_approved_again(self) -> None:
        configure_inventory(self.tenant, po_auto_approve_limit="100.00")
        row = self.make()
        self.acted(row, "submit")

        refused = self.act(row, "approve", user=self.approver)

        self.assert_says(refused, status=approval.NOT_PENDING)
        self.assertIsNone(self.stored_order(row).approved_by)
        self.acted(row, "order")

    def test_an_action_follows_the_campus_of_its_own_key(self) -> None:
        cases = (
            ("submit", UPDATE, Status.DRAFT),
            ("approve", APPROVE, Status.PENDING_APPROVAL),
            ("reject", APPROVE, Status.PENDING_APPROVAL),
            ("order", UPDATE, Status.APPROVED),
            ("cancel", UPDATE, Status.ORDERED),
        )
        elsewhere = campus(self.tenant)
        for action, key, status in cases:
            with self.subTest(action):
                caller = UserFactory(tenant=self.tenant)
                grant(caller, VIEW)
                grant(caller, key, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
                there = purchase_order(self.tenant, status=status, campus=elsewhere)
                self.assertEqual(self.act(there, action, user=caller).status_code, 404)
                self.assertEqual(self.stored_order(there).status, status)
                self.acted(self.make(status), action, user=caller)


class NoticeTests(ApprovalTestCase):
    def test_approvers_and_creator_are_notified(self) -> None:
        creator = UserFactory(tenant=self.tenant, first_name="Sana")
        row = self.make(created_by=creator.pk, po_no="PO-7", total="1250.50")

        self.acted(row, "submit")

        self.assertEqual(self.told("approval-request"), {self.approver.pk})
        (request,) = self.notices("approval-request")
        self.assertEqual((request.category, request.source_id), ("inventory", row.pk))
        self.assertEqual(request.title, "Purchase order to approve")
        self.assertEqual(
            request.body, "Purchase order PO-7 to Paper House, total 1250.50, is pending approval."
        )

        self.acted(row, "reject", user=self.approver, decision_note="Ask Bilal first")
        self.assertEqual(self.told("decision"), {creator.pk, self.user.pk})
        self.acted(row, "submit")
        self.acted(row, "approve", user=self.approver)

        bodies = [
            notice.body for notice in self.notices("decision") if notice.user_id == creator.pk
        ]
        about = "Purchase order PO-7 to Paper House, total 1250.50, was"
        self.assertCountEqual(bodies, [f"{about} returned to draft.", f"{about} approved."])

    def test_an_automatic_approval_tells_the_creator_and_not_the_submitter(self) -> None:
        configure_inventory(self.tenant, po_auto_approve_limit="100.00")
        creator = UserFactory(tenant=self.tenant)

        self.acted(self.make(created_by=creator.pk), "submit")

        self.assertEqual(self.told("decision"), {creator.pk})
        self.assertIn("was approved automatically.", self.notices("decision")[0].body)
        self.assertEqual(self.notices("approval-request"), [])
        self.acted(self.make(created_by=self.user.pk), "submit")
        self.assertEqual(len(self.notices("decision")), 1)

    def test_a_failed_notice_undoes_nothing(self) -> None:
        def fail_in_the_database(*args, **kwargs) -> None:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1/0")  # Breaks the transaction, unlike a plain exception.

        row = self.make()
        with mock.patch(f"{SERVICE}.notify", side_effect=fail_in_the_database) as notify:
            for action, status in (
                ("submit", Status.PENDING_APPROVAL),
                ("reject", Status.DRAFT),
                ("submit", Status.PENDING_APPROVAL),
                ("approve", Status.APPROVED),
            ):
                user = self.user if action == "submit" else self.approver
                self.acted(row, action, user=user)
                self.assertEqual(self.stored_order(row).status, status)

        self.assertEqual(notify.call_count, 4)
        self.assertEqual(self.stored_order(row).total_amount, Decimal("25.00"))
