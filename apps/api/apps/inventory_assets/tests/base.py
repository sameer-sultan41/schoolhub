"""Shared setup for the inventory-assets tests.

The module flag is on and the user holds only the keys a test grants, so a denial comes from
what the test is about.
"""

from __future__ import annotations

import uuid
from decimal import Decimal

from rest_framework.test import APITestCase

from apps.inventory_assets.models import (
    Asset,
    AssetAssignment,
    PurchaseOrder,
    StockAdjustment,
    StockAudit,
    StockAuditItem,
    StockItem,
    StockMovement,
    StockRequest,
)
from apps.inventory_assets.stock_movements.services import post_movement
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    campus,
    enable_feature,
    grant,
)
from apps.school_organization.models import Campus
from core.audit.models import AuditLog
from core.jobs.models import BackgroundJob
from core.jobs.tests.base import run_on_commit
from core.rbac.registry import registry
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

CAMPUSES_URL = "/api/v1/campuses"
SETTINGS_URL = "/api/v1/inventory/settings"
APPROVER_ROLES_URL = "/api/v1/inventory/approver-roles"
SUPPLIERS_URL = "/api/v1/suppliers"
ASSET_CATEGORIES_URL = "/api/v1/asset-categories"
ASSETS_URL = "/api/v1/assets"
ASSET_ASSIGNMENTS_URL = "/api/v1/asset-assignments"
ASSET_MAINTENANCE_URL = "/api/v1/asset-maintenance"
MY_ASSETS_URL = "/api/v1/my-assets"
STOCK_ITEMS_URL = "/api/v1/stock-items"
STOCK_MOVEMENTS_URL = "/api/v1/stock-movements"
STOCK_TRANSFER_URL = f"{STOCK_MOVEMENTS_URL}:transfer"
STOCK_ADJUSTMENTS_URL = "/api/v1/stock-adjustments"
STOCK_REQUESTS_URL = "/api/v1/stock-requests"
STOCK_AUDITS_URL = "/api/v1/inventory-stock-audits"
STOCK_CATALOG_URL = "/api/v1/stock-catalog"
STOCK_CATALOG_CAMPUSES_URL = f"{STOCK_CATALOG_URL}/campuses"
PURCHASE_ORDERS_URL = "/api/v1/purchase-orders"
PURCHASE_INVOICES_URL = "/api/v1/purchase-invoices"

VERSIONED_ORDER_ACTIONS = ("submit", "approve", "reject", "receive")


class InventoryAPITestCase(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        authenticate(self.client, self.user)
        enable_feature(self.tenant, "module.inventory")

    def allow(self, *keys: str, user=None) -> None:
        grant(user or self.user, *keys)

    def allow_everything(self, user=None) -> None:
        """Every key the module declares."""
        self.allow(*[spec.key for spec in registry.for_module("inventory")], user=user)

    def patch_settings(self, **changes):
        return self.client.patch(SETTINGS_URL, changes, format="json")

    def stored_settings(self, tenant=None) -> dict:
        tenant = tenant or self.tenant
        with tenant_context(tenant.id):
            return TenantSettings.objects.get(tenant=tenant).inventory

    def names(self, response) -> list[str]:
        """The `name` of each listed row, in order."""
        self.assertEqual(response.status_code, 200, response.content)
        return [row["name"] for row in response.json()["data"]]

    def audit_entry(self, action: str, instance) -> AuditLog:
        with tenant_context(self.tenant.id):
            return AuditLog.objects.get(
                action=action,
                resource_type=instance._meta.label_lower,
                resource_id=str(instance.pk),
                actor=self.user,
            )

    def field_errors(self, response) -> set[str]:
        return {detail["field"] for detail in response.json()["error"]["details"]}

    def assert_refused(self, response, *fields: str) -> None:
        """A rule refusal naming exactly ``fields``."""
        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(self.field_errors(response), set(fields))

    def run_job(self, url: str, body: dict, **extra) -> BackgroundJob:
        """Post to an endpoint that starts a job, run the job, and return it."""
        response = run_on_commit(self, lambda: self.client.post(url, body, **extra))
        self.assertEqual(response.status_code, 202, response.content)
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])


class AssetTestCase(InventoryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.campus = campus(self.tenant)

    def create(self, **body):
        body = {"name": "Projector", "campus_id": str(self.campus.pk)} | body
        return self.client.post(ASSETS_URL, body, format="json")

    def patch(self, row: Asset, **body):
        return self.client.patch(f"{ASSETS_URL}/{row.pk}", body, format="json")

    def stored(self, row: Asset) -> Asset:
        with tenant_context(self.tenant.id):
            return Asset.objects.get(pk=row.pk)

    def act(self, row: Asset, action: str, **body):
        """`POST /assets/{id}:{action}`."""
        return self.client.post(f"{ASSETS_URL}/{row.pk}:{action}", body, format="json")

    def assignments_of(self, row: Asset) -> list[AssetAssignment]:
        with tenant_context(self.tenant.id):
            return list(AssetAssignment.objects.filter(asset=row))


class StockTestCase(InventoryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.campus = campus(self.tenant)

    def assert_says(self, response, **issues: str) -> None:
        """A rule refusal with exactly these messages; ``__`` in a name stands for a dot."""
        expected = {field.replace("__", "."): issue for field, issue in issues.items()}
        self.assertEqual(response.status_code, 422, response.content)
        details = response.json()["error"]["details"]
        self.assertEqual({row["field"]: row["issue"] for row in details}, expected)

    def assert_key_reused(self, response) -> None:
        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(response.json()["error"]["code"], "idempotency_key_reused")

    def assert_campus_kept(self, place: Campus, *, by: str) -> None:
        """Deleting ``place`` is refused, and rows of kind ``by`` are the only reason."""
        self.allow("school.campus.view", "school.campus.delete")
        response = self.client.delete(f"{CAMPUSES_URL}/{place.pk}")
        self.assertEqual(response.status_code, 422, response.content)
        self.assertIn(f"({by})", response.content.decode())
        with tenant_context(self.tenant.id):
            self.assertIsNone(Campus.objects.get(pk=place.pk).deleted_at)

    def send(self, url: str, body: dict, *, key: str | None = None):
        """A POST with ``key`` as its Idempotency-Key, or a new one."""
        return self.client.post(
            url, body, format="json", HTTP_IDEMPOTENCY_KEY=key or str(uuid.uuid4())
        )

    def move(self, item: StockItem, movement_type: str, quantity, *, key=None, **body):
        """`POST /stock-movements`."""
        body = {
            "stock_item_id": str(item.pk),
            "movement_type": movement_type,
            "quantity": str(quantity),
        } | body
        return self.send(STOCK_MOVEMENTS_URL, body, key=key)

    def transfer(self, source: StockItem, destination: StockItem, quantity, *, key=None, **body):
        body = {
            "from_item_id": str(source.pk),
            "to_item_id": str(destination.pk),
            "quantity": str(quantity),
        } | body
        return self.send(STOCK_TRANSFER_URL, body, key=key)

    def post(self, item: StockItem, movement_type: str, quantity, **fields) -> StockMovement:
        """`post_movement`, called as another module's service would."""
        if (price := fields.get("unit_price")) is not None:
            fields["unit_price"] = Decimal(price)
        with tenant_context(self.tenant.id):
            return post_movement(
                item_id=item.pk,
                movement_type=movement_type,
                quantity=Decimal(quantity),
                actor_id=self.user.pk,
                **fields,
            )

    def stored(self, item: StockItem) -> StockItem:
        with tenant_context(self.tenant.id):
            return StockItem.objects.get(pk=item.pk)

    def holding(self, item: StockItem) -> tuple[Decimal, Decimal | None]:
        """The item's stored balance and average cost."""
        stored = self.stored(item)
        return stored.current_quantity, stored.unit_cost

    def movements_of(self, item: StockItem) -> list[StockMovement]:
        """Oldest first."""
        with tenant_context(self.tenant.id):
            return list(StockMovement.objects.filter(stock_item=item).order_by("moved_at"))

    def draft_order(self, *lines: dict, **body):
        """`POST /purchase-orders`."""
        return self.client.post(PURCHASE_ORDERS_URL, body | {"lines": lines}, format="json")

    def edit_order(self, row: PurchaseOrder, **body):
        """`PATCH /purchase-orders/{id}`."""
        return self.client.patch(f"{PURCHASE_ORDERS_URL}/{row.pk}", body, format="json")

    def order_version(self, row: PurchaseOrder) -> str:
        """The `updated_at` a user who opens ``row`` now would send with an action."""
        with tenant_context(row.tenant_id):
            return PurchaseOrder.objects.get(pk=row.pk).updated_at.isoformat()

    def change_order(self, row: PurchaseOrder, action: str, **body):
        """`POST /purchase-orders/{id}:{action}`, with the order's version now unless given."""
        if action in VERSIONED_ORDER_ACTIONS:
            body = {"updated_at": self.order_version(row)} | body
        return self.client.post(f"{PURCHASE_ORDERS_URL}/{row.pk}:{action}", body, format="json")

    def adjustment_approver(self):
        """Another user who may decide on adjustments, without whom none can be requested."""
        approver = UserFactory(tenant=self.tenant)
        self.allow("inventory.stock-adjustment.approve", user=approver)
        return approver

    def request_adjustment(self, item: StockItem, quantity_delta, **body):
        """`POST /stock-adjustments`."""
        body = {
            "stock_item_id": str(item.pk),
            "kind": "adjustment",
            "quantity_delta": str(quantity_delta),
            "reason": "Counted again",
        } | body
        return self.client.post(STOCK_ADJUSTMENTS_URL, body, format="json")

    def decide(self, row: StockAdjustment, action: str, **body):
        """`POST /stock-adjustments/{id}:{action}`."""
        url = f"{STOCK_ADJUSTMENTS_URL}/{row.pk}:{action}"
        return self.client.post(url, body, format="json")

    def stored_adjustment(self, row: StockAdjustment) -> StockAdjustment:
        with tenant_context(self.tenant.id):
            return StockAdjustment.objects.get(pk=row.pk)

    def start_audit(self, *, campus_id=None, **body):
        """`POST /inventory-stock-audits`."""
        body = {"campus_id": str(campus_id or self.campus.pk)} | body
        return self.client.post(STOCK_AUDITS_URL, body, format="json")

    def enter_counts(self, row: StockAudit, lines, **line_fields):
        """`PATCH /inventory-stock-audits/{id}/items` for (stock item, counted) pairs."""
        items = [
            {
                "stock_item_id": str(item.pk),
                "counted_quantity": None if counted is None else str(counted),
            }
            | line_fields
            for item, counted in lines
        ]
        url = f"{STOCK_AUDITS_URL}/{row.pk}/items"
        return self.client.patch(url, {"items": items}, format="json")

    def change_audit(self, row: StockAudit, action: str):
        """`POST /inventory-stock-audits/{id}:{action}`."""
        return self.client.post(f"{STOCK_AUDITS_URL}/{row.pk}:{action}", {}, format="json")

    def stored_audit(self, row: StockAudit) -> StockAudit:
        with tenant_context(self.tenant.id):
            return StockAudit.objects.get(pk=row.pk)

    def sheet_line(self, row: StockAudit, item: StockItem) -> StockAuditItem:
        """The item's stored line on the count sheet."""
        with tenant_context(self.tenant.id):
            return StockAuditItem.objects.get(stock_audit=row, stock_item=item)

    def request_stock(self, lines, *, campus_id=None, **body):
        """`POST /stock-requests` for ``lines``, a list of (stock item, quantity)."""
        body = {
            "campus_id": str(campus_id or self.campus.pk),
            "items": self.line_bodies(lines),
        } | body
        return self.client.post(STOCK_REQUESTS_URL, body, format="json")

    def change_request(self, row: StockRequest, action: str, **body):
        """`POST /stock-requests/{id}:{action}`, for every action but `issue`."""
        url = f"{STOCK_REQUESTS_URL}/{row.pk}:{action}"
        return self.client.post(url, body, format="json")

    def issue(self, row: StockRequest, lines, *, key: str | None = None, seen: str | None = None):
        """`POST /stock-requests/{id}:issue` by a user who saw ``seen``, or the row of now."""
        url = f"{STOCK_REQUESTS_URL}/{row.pk}:issue"
        body = {"updated_at": seen or self.version(row), "items": self.line_bodies(lines)}
        return self.send(url, body, key=key)

    def version(self, row: StockRequest) -> str:
        """The stored `updated_at`, also of another school's row."""
        with tenant_context(row.tenant_id):
            return StockRequest.objects.get(pk=row.pk).updated_at.isoformat()

    def line_bodies(self, lines) -> list[dict]:
        return [{"item_id": str(item.pk), "quantity": str(quantity)} for item, quantity in lines]

    def stored_request(self, row: StockRequest) -> StockRequest:
        with tenant_context(self.tenant.id):
            return StockRequest.objects.get(pk=row.pk)

    def issued(self, row: StockRequest) -> dict[uuid.UUID, Decimal]:
        """How much of each stock item the request has had handed over."""
        with tenant_context(self.tenant.id):
            return dict(row.items.values_list("stock_item_id", "issued_quantity"))
