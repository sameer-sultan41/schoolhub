"""Shared requests for the maintenance tests."""

from __future__ import annotations

from apps.fees_finance.models import Expense
from apps.inventory_assets.asset_assignments.tests.base import CustodyTestCase
from apps.inventory_assets.models import AssetMaintenance
from apps.inventory_assets.tests.base import ASSET_MAINTENANCE_URL
from core.tenancy.context import tenant_context

VIEW, CREATE, UPDATE = (f"inventory.maintenance.{name}" for name in ("view", "create", "update"))


class MaintenanceTestCase(CustodyTestCase):
    def schedule(self, row, **body):
        """`POST /asset-maintenance` for asset ``row``."""
        body = {"asset_id": str(row.pk), "maintenance_type": "repair"} | body
        return self.client.post(ASSET_MAINTENANCE_URL, body, format="json")

    def edit(self, record, **body):
        return self.client.patch(f"{ASSET_MAINTENANCE_URL}/{record.pk}", body, format="json")

    def move(self, record, action: str, **body):
        """`POST /asset-maintenance/{id}:{action}`."""
        url = f"{ASSET_MAINTENANCE_URL}/{record.pk}:{action}"
        return self.client.post(url, body, format="json")

    def moved(self, record, action: str, **body) -> dict:
        """The record as answered by an action that must be accepted."""
        response = self.move(record, action, **body)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def read(self, record) -> dict:
        response = self.client.get(f"{ASSET_MAINTENANCE_URL}/{record.pk}")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def stored_record(self, record) -> AssetMaintenance:
        with tenant_context(self.tenant.id):
            return AssetMaintenance.objects.get(pk=record.pk)

    def expenses(self) -> list[Expense]:
        with tenant_context(self.tenant.id):
            return list(Expense.objects.select_related("expense_category").order_by("created_at"))

    def assert_asset_status(self, row, expected: str) -> None:
        self.assertEqual(self.stored(row).status, expected)
