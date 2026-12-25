"""A staff member who still holds a school asset cannot leave or be deleted."""

from __future__ import annotations

from apps.inventory_assets.asset_assignments.services import Handover, assign_asset
from apps.inventory_assets.models import Asset, AssetAssignment, AssetStatus
from apps.inventory_assets.tests.base import ASSET_ASSIGNMENTS_URL, AssetTestCase
from apps.inventory_assets.tests.concurrency import InventoryConcurrencyTestCase
from apps.inventory_assets.tests.factories import (
    AssetFactory,
    CampusFactory,
    StaffFactory,
    asset,
    assignment,
    disable_feature,
    enable_feature,
    returned_assignment,
    room,
    staff_member,
)
from apps.staff_management.models import EmploymentStatus, Staff
from core.tenancy.context import tenant_atomic, tenant_context

STAFF_URL = "/api/v1/staff"
EXIT = {"exit_date": "2026-06-30", "exit_reason": "Relocating"}


class StaffClearanceTests(AssetTestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.staff")
        self.allow(
            "staff.staff.view",
            "staff.staff.delete",
            "inventory.asset.view",
            "inventory.asset.assign",
        )
        self.person = staff_member(self.tenant, campus=self.campus)

    def hold(self, name: str, tag: str, **fields) -> AssetAssignment:
        fields = {"status": AssetStatus.ASSIGNED, "campus": self.campus} | fields
        held = asset(self.tenant, name=name, asset_tag=tag, **fields)
        return assignment(self.tenant, asset=held, staff=self.person)

    def leave(self):
        return self.client.post(f"{STAFF_URL}/{self.person.pk}:exit", EXIT, format="json")

    def employment_status(self) -> str:
        with tenant_context(self.tenant.id):
            return Staff.objects.get(pk=self.person.pk).employment_status

    def assert_blocked(self, message: str) -> None:
        response = self.leave()
        self.assertEqual(response.status_code, 422, response.content)
        (detail,) = response.json()["error"]["details"]
        self.assertEqual(detail["issue"], message)
        self.assertEqual(self.employment_status(), EmploymentStatus.ACTIVE)

    def assert_left(self) -> None:
        response = self.leave()
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.employment_status(), EmploymentStatus.RESIGNED)

    def test_staff_holding_assets_cannot_exit_and_the_refusal_names_them(self) -> None:
        self.hold("Projector", "AST-2")
        self.hold("Laptop", "AST-1")

        self.assert_blocked(
            "2 school assets not returned: Laptop (AST-1), Projector (AST-2). "
            "Each must be returned first."
        )

    def test_only_the_first_five_assets_are_named(self) -> None:
        for number in range(1, 8):
            self.hold("Key", f"AST-{number}")

        named = ", ".join(f"Key (AST-{number})" for number in range(1, 6))
        self.assert_blocked(
            f"7 school assets not returned: {named} and 2 more. Each must be returned first."
        )

    def test_an_asset_in_repair_is_still_held(self) -> None:
        self.hold("Laptop", "AST-1", status=AssetStatus.UNDER_MAINTENANCE)

        self.assert_blocked(
            "1 school asset not returned: Laptop (AST-1). Each must be returned first."
        )

    def test_exit_succeeds_after_the_asset_is_returned(self) -> None:
        held = self.hold("Laptop", "AST-1")
        self.assertEqual(self.leave().status_code, 422)

        returned = self.client.post(
            f"{ASSET_ASSIGNMENTS_URL}/{held.pk}:return",
            {"returned_on": str(self.tenant.local_date()), "condition": "good"},
            format="json",
        )
        self.assertEqual(returned.status_code, 200, returned.content)

        self.assert_left()

    def test_assets_of_others_and_returned_ones_do_not_block(self) -> None:
        returned_assignment(self.tenant, staff=self.person)
        assignment(self.tenant)
        assignment(self.tenant, room=room(self.tenant))

        self.assert_left()

    def test_exit_is_unaffected_when_the_module_is_off(self) -> None:
        self.hold("Laptop", "AST-1")
        disable_feature(self.tenant, "module.inventory")

        self.assert_left()

    def test_a_staff_member_holding_an_asset_cannot_be_deleted(self) -> None:
        self.hold("Laptop", "AST-1")

        response = self.client.delete(f"{STAFF_URL}/{self.person.pk}")

        self.assertEqual(response.status_code, 409, response.content)
        self.assertIn("Laptop (AST-1)", response.content.decode())
        with tenant_context(self.tenant.id):
            self.assertIsNone(Staff.objects.get(pk=self.person.pk).deleted_at)


class ExitRaceTests(InventoryConcurrencyTestCase):
    keys = ("staff.staff.view", "staff.staff.delete")

    def test_an_assignment_that_commits_first_refuses_the_exit(self) -> None:
        """The other order is in `asset_assignments/tests/test_concurrency.py`."""
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.staff")
            home = CampusFactory(tenant=self.tenant)
            person = StaffFactory(tenant=self.tenant, campus=home)
            row = AssetFactory(tenant=self.tenant, campus=home)

        def assign() -> None:
            assign_asset(
                assets=Asset.objects.all(),
                asset_id=row.pk,
                handover=Handover(staff_id=person.pk, assigned_on=self.tenant.local_date()),
                actor_id=self.user.pk,
            )

        response = self.post_during(assign, f"{STAFF_URL}/{person.pk}:exit", EXIT)

        self.assertEqual(response.status_code, 422, response.content)
        self.assertIn(row.asset_tag, response.content.decode())
        with tenant_atomic(self.tenant.id):
            person.refresh_from_db()
        self.assertEqual(person.employment_status, EmploymentStatus.ACTIVE)
