"""Two edits of one supplier at once (L30)."""

from __future__ import annotations

from apps.inventory_assets.models import Supplier, SupplierStatus
from apps.inventory_assets.tests.base import SUPPLIERS_URL
from apps.inventory_assets.tests.concurrency import InventoryConcurrencyTestCase
from apps.inventory_assets.tests.factories import SupplierFactory
from core.audit.models import AuditLog
from core.tenancy.context import tenant_atomic


class SupplierEditTests(InventoryConcurrencyTestCase):
    keys = ("inventory.supplier.view", "inventory.supplier.update")

    def test_a_phone_edit_does_not_undo_a_deactivation(self) -> None:
        with tenant_atomic(self.tenant.id):
            row = SupplierFactory(tenant=self.tenant)

        def deactivate() -> None:
            Supplier.objects.filter(pk=row.pk).update(status=SupplierStatus.INACTIVE)

        response = self.patch_during(deactivate, f"{SUPPLIERS_URL}/{row.pk}", {"phone": "042-111"})

        self.assertEqual(response.status_code, 200, response.content)
        with tenant_atomic(self.tenant.id):
            row.refresh_from_db()
            entry = AuditLog.objects.get(action="update", resource_id=row.pk)
        self.assertEqual((row.status, row.phone), (SupplierStatus.INACTIVE, "042-111"))
        self.assertEqual(entry.before["status"], SupplierStatus.INACTIVE)
