"""Drafts written while another connection holds an uncommitted change (L30)."""

from __future__ import annotations

from decimal import Decimal

from apps.inventory_assets.models import PurchaseOrder, PurchaseOrderStatus
from apps.inventory_assets.purchase_orders.services.approval import NOT_PENDING, approve_order
from apps.inventory_assets.purchase_orders.services.drafts import NOT_DRAFT, create_draft
from apps.inventory_assets.tests.base import PURCHASE_ORDERS_URL
from apps.inventory_assets.tests.concurrency import InventoryConcurrencyTestCase
from apps.inventory_assets.tests.factories import (
    UserFactory,
    campus,
    grant,
    order_state,
    purchase_order,
    supplier,
)
from core.notifications.models import Notification
from core.tenancy.context import tenant_atomic


class PurchaseOrderRaceTests(InventoryConcurrencyTestCase):
    keys = (
        "inventory.purchase-order.view",
        "inventory.purchase-order.create",
        "inventory.purchase-order.update",
        "inventory.purchase-order.approve",
    )

    def test_two_drafts_at_once_get_different_numbers(self) -> None:
        with tenant_atomic(self.tenant.id):
            header = {
                "supplier_id": supplier(self.tenant).pk,
                "campus_id": campus(self.tenant).pk,
            }

        def draft_first() -> None:
            create_draft(header, lines=[], tenant_id=self.tenant.pk, user=self.user)

        response = self.post_during(draft_first, PURCHASE_ORDERS_URL, header)

        self.assertEqual(response.status_code, 201, response.content)
        year = self.tenant.local_date().year
        with tenant_atomic(self.tenant.id):
            numbers = sorted(PurchaseOrder.objects.values_list("po_no", flat=True))
        self.assertEqual(numbers, [f"PO-{year}-00001", f"PO-{year}-00002"])
        self.assertEqual(response.json()["data"]["po_no"], numbers[1])

    def test_an_edit_that_waited_for_a_status_change_is_refused(self) -> None:
        with tenant_atomic(self.tenant.id):
            row = purchase_order(self.tenant)

        def submit() -> None:
            PurchaseOrder.objects.filter(pk=row.pk).update(
                **order_state(PurchaseOrderStatus.PENDING_APPROVAL)
            )

        body = {"notes": "Too late", "lines": []}
        response = self.patch_during(submit, f"{PURCHASE_ORDERS_URL}/{row.pk}", body)

        self.assert_says(response, "status", NOT_DRAFT)
        with tenant_atomic(self.tenant.id):
            row.refresh_from_db()
            self.assertEqual((row.notes, row.lines.count()), ("", 1))
            self.assertEqual(row.total_amount, Decimal(25))

    def test_two_approvers_at_once_record_one_decision(self) -> None:
        with tenant_atomic(self.tenant.id):
            buyer, first = UserFactory.create_batch(2, tenant=self.tenant)
            grant(first, "inventory.purchase-order.approve")
            row = purchase_order(
                self.tenant,
                status=PurchaseOrderStatus.PENDING_APPROVAL,
                created_by=buyer.pk,
                submitted_by=buyer.pk,
            )

        def approve_first() -> None:
            approve_order(PurchaseOrder.objects.all(), row.pk, user=first)

        response = self.post_during(approve_first, f"{PURCHASE_ORDERS_URL}/{row.pk}:approve", {})

        self.assert_says(response, "status", NOT_PENDING)
        with tenant_atomic(self.tenant.id):
            row.refresh_from_db()
            told = Notification.objects.filter(event_key="inventory.po-decision")
            self.assertEqual([notice.user_id for notice in told], [buyer.pk])
        self.assertEqual((row.status, row.approved_by), ("approved", first.pk))
