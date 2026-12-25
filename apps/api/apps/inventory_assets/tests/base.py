"""Shared setup for the inventory-assets tests.

The module flag is on and the user holds only the keys a test grants, so a denial comes from
what the test is about.
"""

from __future__ import annotations

from rest_framework.test import APITestCase

from apps.inventory_assets.models import Asset, AssetAssignment
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    campus,
    enable_feature,
    grant,
)
from core.audit.models import AuditLog
from core.jobs.models import BackgroundJob
from core.jobs.tests.base import run_on_commit
from core.rbac.registry import registry
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

SETTINGS_URL = "/api/v1/inventory/settings"
SUPPLIERS_URL = "/api/v1/suppliers"
ASSET_CATEGORIES_URL = "/api/v1/asset-categories"
ASSETS_URL = "/api/v1/assets"
ASSET_ASSIGNMENTS_URL = "/api/v1/asset-assignments"
ASSET_MAINTENANCE_URL = "/api/v1/asset-maintenance"
MY_ASSETS_URL = "/api/v1/my-assets"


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

    def run_job(self, url: str, body: dict, **extra) -> BackgroundJob:
        """Post to an endpoint that starts a job, run the job, and return it."""
        response = run_on_commit(self, lambda: self.client.post(url, body, **extra))
        self.assertEqual(response.status_code, 202, response.content)
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])

    def assignments_of(self, row: Asset) -> list[AssetAssignment]:
        with tenant_context(self.tenant.id):
            return list(AssetAssignment.objects.filter(asset=row))
