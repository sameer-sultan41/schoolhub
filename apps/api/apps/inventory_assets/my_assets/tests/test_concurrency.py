"""Fault reports that meet an uncommitted change on another connection (L30)."""

from __future__ import annotations

from collections.abc import Callable

from apps.inventory_assets.asset_assignments.services import lock_assignment, return_asset
from apps.inventory_assets.models import AssetAssignment, AssetMaintenance, AssetStatus
from apps.inventory_assets.my_assets.services import held_by, lock_held, report_fault
from apps.inventory_assets.tests.base import MY_ASSETS_URL
from apps.inventory_assets.tests.concurrency import InventoryConcurrencyTestCase
from apps.inventory_assets.tests.factories import assignment, staff_member
from core.tenancy.context import tenant_atomic


class FaultReportRaceTests(InventoryConcurrencyTestCase):
    keys = ("inventory.custody.view", "inventory.custody.report-fault")

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            holder = staff_member(self.tenant, user_id=self.user.pk)
            self.held = assignment(self.tenant, staff=holder)

    def report_during(self, change: Callable[[], None]):
        url = f"{MY_ASSETS_URL}/{self.held.asset_id}:report-fault"
        return self.post_during(change, url, {"description": "Second"})

    def descriptions(self) -> list[str]:
        with tenant_atomic(self.tenant.id):
            return list(AssetMaintenance.objects.values_list("fault_description", flat=True))

    def test_two_reports_at_once_create_one_record(self) -> None:
        def report_first() -> None:
            row = lock_held(held_by(self.user.pk), self.held.asset_id).asset
            report_fault(row, description="First", reporter_id=self.user.pk)

        response = self.report_during(report_first)

        self.assertEqual(response.status_code, 422, response.content)
        (detail,) = response.json()["error"]["details"]
        self.assertEqual(detail["field"], "asset_id")
        self.assertEqual(self.descriptions(), ["First"])

    def test_a_return_that_commits_first_makes_the_report_a_404(self) -> None:
        def give_back() -> None:
            return_asset(
                assignment=lock_assignment(AssetAssignment.objects.all(), self.held.pk),
                returned_on=self.tenant.local_date(),
                condition="good",
                actor_id=self.user.pk,
            )

        response = self.report_during(give_back)

        self.assertEqual(response.status_code, 404, response.content)
        self.assertEqual(self.descriptions(), [])
        with tenant_atomic(self.tenant.id):
            self.held.asset.refresh_from_db()
        self.assertEqual(self.held.asset.status, AssetStatus.IN_STORE)
