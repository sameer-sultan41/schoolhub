"""Assignments that meet an uncommitted change on another connection (L30)."""

from __future__ import annotations

from apps.inventory_assets.asset_assignments.services import assign_asset
from apps.inventory_assets.models import AssetAssignment, AssetStatus
from apps.inventory_assets.tests.base import ASSETS_URL
from apps.inventory_assets.tests.concurrency import InventoryConcurrencyTestCase
from apps.inventory_assets.tests.factories import AssetFactory, CampusFactory, StaffFactory
from apps.staff_management.models import EmploymentStatus, Staff
from core.tenancy.context import tenant_atomic


class AssignmentRaceTests(InventoryConcurrencyTestCase):
    keys = ("inventory.asset.view", "inventory.asset.assign")

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            home = CampusFactory(tenant=self.tenant)
            self.first, self.second = StaffFactory.create_batch(2, tenant=self.tenant, campus=home)
            self.row = AssetFactory(tenant=self.tenant, campus=home)
        self.today = self.tenant.local_date()

    def assign_second_during(self, change):
        return self.post_during(
            change,
            f"{ASSETS_URL}/{self.row.pk}:assign",
            {"staff_id": str(self.second.pk), "assigned_on": str(self.today)},
        )

    def holders(self) -> list:
        with tenant_atomic(self.tenant.id):
            return list(AssetAssignment.objects.values_list("staff_id", flat=True))

    def test_two_simultaneous_assignments_leave_one_active_row(self) -> None:
        def assign_first() -> None:
            assign_asset(
                asset=self.row,
                staff_id=self.first.pk,
                assigned_on=self.today,
                actor_id=self.first.pk,
            )

        response = self.assign_second_during(assign_first)

        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(self.holders(), [self.first.pk])

    def test_an_exit_that_commits_first_refuses_the_assignment(self) -> None:
        def leave() -> None:
            Staff.objects.filter(pk=self.second.pk).update(
                employment_status=EmploymentStatus.RESIGNED
            )

        response = self.assign_second_during(leave)

        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(self.holders(), [])
        with tenant_atomic(self.tenant.id):
            self.row.refresh_from_db()
        self.assertEqual(self.row.status, AssetStatus.IN_STORE)
