"""Assignments that meet an uncommitted change on another connection (L30)."""

from __future__ import annotations

from apps.inventory_assets.asset_assignments.services import Handover, assign_asset
from apps.inventory_assets.models import Asset, AssetAssignment, AssetStatus
from apps.inventory_assets.tests.base import ASSET_ASSIGNMENTS_URL, ASSETS_URL
from apps.inventory_assets.tests.concurrency import (
    CampusMoveTestCase,
    InventoryConcurrencyTestCase,
)
from apps.inventory_assets.tests.factories import (
    AssetFactory,
    CampusFactory,
    StaffFactory,
    assignment,
)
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
                assets=Asset.objects.all(),
                asset_id=self.row.pk,
                handover=Handover(staff_id=self.first.pk, assigned_on=self.today),
                actor_id=self.first.pk,
            )

        response = self.assign_second_during(assign_first)

        self.assertEqual(response.status_code, 422, response.content)
        # The status read under the lock refuses it, not the unique index.
        (detail,) = response.json()["error"]["details"]
        self.assertIn("is assigned. Only an asset in store", detail["issue"])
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


class ReturnRaceTests(InventoryConcurrencyTestCase):
    keys = ("inventory.asset.view", "inventory.asset.assign")

    def test_the_audit_before_shows_a_change_that_commits_first(self) -> None:
        with tenant_atomic(self.tenant.id):
            row = assignment(self.tenant)
        today = self.tenant.local_date()

        def set_due_date() -> None:
            AssetAssignment.objects.filter(pk=row.pk).update(due_back_on=today)

        response = self.post_during(
            set_due_date,
            f"{ASSET_ASSIGNMENTS_URL}/{row.pk}:return",
            {"returned_on": str(today), "condition": "good"},
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.audit_before("return", row)["due_back_on"], str(today))


class CustodyCampusMoveTests(CampusMoveTestCase):
    """An asset that moves out of the caller's campus while the request waits for its lock."""

    campus_keys = ("inventory.asset.view", "inventory.asset.assign")

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            self.row = AssetFactory(tenant=self.tenant, campus=self.home)
            teacher = StaffFactory(tenant=self.tenant, campus=self.home)
        self.today = str(self.tenant.local_date())
        self.handover = {"staff_id": str(teacher.pk), "assigned_on": self.today}

    def assert_not_assigned(self) -> None:
        self.assert_only_moved(self.row)
        with tenant_atomic(self.tenant.id):
            self.assertFalse(AssetAssignment.objects.exists())

    def test_assign_answers_404(self) -> None:
        response = self.post_during(
            self.move_away(self.row), f"{ASSETS_URL}/{self.row.pk}:assign", self.handover
        )

        self.assertEqual(response.status_code, 404, response.content)
        self.assert_not_assigned()

    def test_bulk_assign_answers_as_for_an_unknown_asset(self) -> None:
        response = self.post_during(
            self.move_away(self.row),
            f"{ASSETS_URL}:bulk-assign",
            self.handover | {"asset_ids": [str(self.row.pk)]},
        )

        self.assertEqual(response.status_code, 422, response.content)
        (detail,) = response.json()["error"]["details"]
        self.assertEqual(
            (detail["field"], detail["issue"]), ("asset_ids", "Choose existing assets.")
        )
        self.assert_not_assigned()

    def test_return_answers_404(self) -> None:
        with tenant_atomic(self.tenant.id):
            held = AssetFactory(tenant=self.tenant, campus=self.home, status=AssetStatus.ASSIGNED)
            row = assignment(self.tenant, asset=held)

        response = self.post_during(
            self.move_away(held),
            f"{ASSET_ASSIGNMENTS_URL}/{row.pk}:return",
            {"returned_on": self.today, "condition": "good"},
        )

        self.assertEqual(response.status_code, 404, response.content)
        self.assert_only_moved(held)
        with tenant_atomic(self.tenant.id):
            row.refresh_from_db()
        self.assertEqual(row.status, "active")
