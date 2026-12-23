"""`GET/PATCH /inventory/settings`: defaults, merging, the rules between keys, and access."""

from __future__ import annotations

import uuid

from django.utils import timezone

from apps.inventory_assets.settings.services import MAX_TIER_ROLES, PO_APPROVE_KEY
from apps.inventory_assets.tests.base import SETTINGS_URL, InventoryAPITestCase
from apps.inventory_assets.tests.factories import (
    UserFactory,
    authenticate,
    configure_inventory,
    disable_feature,
    expense_category,
    grant_default_role,
    store_inventory,
)
from core.audit.models import AuditLog
from core.rbac.models import Permission, Role
from core.tenancy.context import tenant_context

DEFAULTS = {
    "asset_tag_pattern": "AST-{seq:05d}",
    "po_no_pattern": "PO-{year}-{seq:05d}",
    "po_auto_approve_limit": "0.00",
    "po_approval_tiers": [],
    "po_approval_tiers_malformed": False,
    "stock_requests_need_approval": False,
    "default_expense_category_id": None,
}


class InventorySettingsTests(InventoryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.approve_permission = Permission.objects.get(key=PO_APPROVE_KEY)
        self.role = self.approver_role(slug="buyer")

    def approver_role(self, **fields) -> Role:
        role = Role.objects.create(**({"tenant": self.tenant, "name": "Buyer"} | fields))
        role.permissions.add(self.approve_permission)
        return role

    def tiers(self, *limits: str | None) -> list[dict]:
        """One tier per limit, each approved by this school's own role."""
        return [{"up_to": limit, "role_ids": [str(self.role.pk)]} for limit in limits]

    def read(self) -> dict:
        response = self.client.get(SETTINGS_URL)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def test_settings_default_when_the_column_is_empty(self) -> None:
        configure_inventory(self.tenant)

        self.assertEqual(self.read(), DEFAULTS)

    def test_a_malformed_stored_value_reads_as_its_default(self) -> None:
        configure_inventory(
            self.tenant,
            asset_tag_pattern="no sequence",
            po_no_pattern=7,
            po_auto_approve_limit="NaN",
            po_approval_tiers=[{"up_to": "10.00", "role_ids": [str(self.role.pk)]}],
            stock_requests_need_approval="yes",
            default_expense_category_id="not-a-uuid",
        )

        self.assertEqual(self.read(), DEFAULTS | {"po_approval_tiers_malformed": True})

    def test_malformed_tiers_are_flagged_until_valid_ones_are_saved(self) -> None:
        unusable = {
            "not a list": "everyone",
            "null": None,
            "no limitless last tier": self.tiers("10.00"),
            "a bad tier": [*self.tiers("10.00"), {"up_to": None, "role_ids": "buyer"}],
            "out of order": self.tiers("20.00", "10.00", None),
        }
        for name, stored in unusable.items():
            with self.subTest(name):
                configure_inventory(self.tenant, po_approval_tiers=stored)
                self.assertIs(self.read()["po_approval_tiers_malformed"], True)

        other_key = self.patch_settings(stock_requests_need_approval=True).json()["data"]
        self.assertIs(other_key["po_approval_tiers_malformed"], True)
        ignored = self.patch_settings(po_approval_tiers_malformed=False)
        self.assertEqual(ignored.status_code, 200, ignored.content)
        self.assertIs(self.read()["po_approval_tiers_malformed"], True)

        repaired = self.patch_settings(po_approval_tiers=self.tiers(None)).json()["data"]
        self.assertIs(repaired["po_approval_tiers_malformed"], False)
        self.assertIs(self.read()["po_approval_tiers_malformed"], False)
        self.assertNotIn("po_approval_tiers_malformed", self.stored_settings())

    def test_settings_that_are_not_an_object_read_as_malformed_tiers(self) -> None:
        for stored in ([], "everyone", 7):
            with self.subTest(stored=stored):
                store_inventory(self.tenant, stored)
                self.assertEqual(self.read(), DEFAULTS | {"po_approval_tiers_malformed": True})

        other_key = self.patch_settings(stock_requests_need_approval=True).json()["data"]
        self.assertIs(other_key["po_approval_tiers_malformed"], True)
        repaired = self.patch_settings(po_approval_tiers=self.tiers(None)).json()["data"]
        self.assertIs(repaired["po_approval_tiers_malformed"], False)

    def test_tiers_that_are_unset_are_not_malformed(self) -> None:
        configure_inventory(self.tenant, po_approval_tiers=[])

        self.assertIs(self.read()["po_approval_tiers_malformed"], False)

    def test_a_tier_role_must_hold_the_approve_key(self) -> None:
        clerk = Role.objects.create(tenant=self.tenant, slug="clerk", name="Clerk")
        tiers = [
            *self.tiers("20000"),
            {"up_to": None, "role_ids": [str(self.role.pk), str(clerk.pk)]},
        ]

        refused = self.patch_settings(po_approval_tiers=tiers)

        self.assert_refused(refused, "po_approval_tiers.1.role_ids")
        (detail,) = refused.json()["error"]["details"]
        self.assertEqual(
            detail["issue"], f"This role is not allowed to approve purchase orders: {clerk.pk}."
        )
        clerk.permissions.add(self.approve_permission)
        accepted = self.patch_settings(po_approval_tiers=tiers)
        self.assertEqual(accepted.status_code, 200, accepted.content)

    def test_patch_keeps_keys_it_did_not_send(self) -> None:
        configure_inventory(
            self.tenant, asset_tag_pattern="TAG-{seq}", po_auto_approve_limit="500.00"
        )

        response = self.patch_settings(stock_requests_need_approval=True)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            self.stored_settings(),
            {
                "asset_tag_pattern": "TAG-{seq}",
                "po_auto_approve_limit": "500.00",
                "stock_requests_need_approval": True,
            },
        )

    def test_money_is_stored_and_returned_as_two_place_strings(self) -> None:
        response = self.patch_settings(
            po_auto_approve_limit=1500.5, po_approval_tiers=self.tiers("20000", None)
        )

        self.assertEqual(response.status_code, 200, response.content)
        expected = {
            "po_auto_approve_limit": "1500.50",
            "po_approval_tiers": self.tiers("20000.00", None),
        }
        self.assertEqual(self.stored_settings(), expected)
        self.assertEqual(self.read(), {**DEFAULTS, **expected})

    def test_a_negative_limit_is_refused(self) -> None:
        response = self.patch_settings(po_auto_approve_limit="-0.01")

        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(self.field_errors(response), {"po_auto_approve_limit"})

    def test_tiers_must_ascend_and_end_open(self) -> None:
        cases = (
            ("descending", ("50000", "20000", None), "po_approval_tiers.1.up_to"),
            ("equal", ("50000", "50000", None), "po_approval_tiers.1.up_to"),
            ("descending and closed", ("50000", "20000"), "po_approval_tiers.1.up_to"),
            ("closed last tier", ("20000", "50000"), "po_approval_tiers.1.up_to"),
            ("open tier before the last", (None, None), "po_approval_tiers.0.up_to"),
        )
        for name, limits, field in cases:
            with self.subTest(name):
                self.assert_refused(
                    self.patch_settings(po_approval_tiers=self.tiers(*limits)), field
                )

        accepted = self.patch_settings(po_approval_tiers=self.tiers("20000", "50000", None))
        self.assertEqual(accepted.status_code, 200, accepted.content)

    def test_a_tier_limit_must_be_above_the_auto_approve_limit(self) -> None:
        at_limit = self.patch_settings(
            po_auto_approve_limit="20000", po_approval_tiers=self.tiers("20000", None)
        )
        above = self.patch_settings(
            po_auto_approve_limit="20000", po_approval_tiers=self.tiers("20000.01", None)
        )

        self.assert_refused(at_limit, "po_approval_tiers.0.up_to")
        self.assertEqual(above.status_code, 200, above.content)

    def test_raising_only_the_limit_is_checked_against_the_stored_tiers(self) -> None:
        configure_inventory(self.tenant, po_approval_tiers=self.tiers("20000.00", None))

        self.assert_refused(
            self.patch_settings(po_auto_approve_limit="20000"), "po_auto_approve_limit"
        )
        below = self.patch_settings(po_auto_approve_limit="19999.99")
        self.assertEqual(below.status_code, 200, below.content)

    def test_a_tier_role_must_be_one_the_school_can_use(self) -> None:
        shared = self.approver_role(tenant=None, slug="shared-buyer")
        deleted = self.approver_role(slug="gone", deleted_at=timezone.now())
        platform = self.approver_role(tenant=None, slug="platform-buyer", is_platform=True)
        restricted = self.approver_role(slug="parent-like", is_restricted_principal=True)
        cases = {
            "deleted": deleted.pk,
            "platform": platform.pk,
            "restricted": restricted.pk,
            "unknown": uuid.uuid4(),
        }
        for name, role_id in cases.items():
            with self.subTest(name):
                tiers = [*self.tiers("20000"), {"up_to": None, "role_ids": [str(role_id)]}]
                self.assert_refused(
                    self.patch_settings(po_approval_tiers=tiers), "po_approval_tiers.1.role_ids"
                )

        usable = [{"up_to": None, "role_ids": [str(self.role.pk), str(shared.pk)]}]
        accepted = self.patch_settings(po_approval_tiers=usable)
        self.assertEqual(accepted.status_code, 200, accepted.content)

    def test_a_tier_names_each_role_once_and_no_more_than_the_maximum(self) -> None:
        roles = [str(self.approver_role(slug=f"buyer-{n}").pk) for n in range(MAX_TIER_ROLES + 1)]
        cases = {"twice": [roles[0], roles[0]], "too many": roles}
        for name, role_ids in cases.items():
            with self.subTest(name):
                refused = self.patch_settings(
                    po_approval_tiers=[{"up_to": None, "role_ids": role_ids}]
                )
                self.assertEqual(refused.status_code, 400, refused.content)
                self.assertEqual(self.field_errors(refused), {"po_approval_tiers.0.role_ids"})

        accepted = self.patch_settings(
            po_approval_tiers=[{"up_to": None, "role_ids": roles[:MAX_TIER_ROLES]}]
        )
        self.assertEqual(accepted.status_code, 200, accepted.content)

    def test_a_role_deleted_since_does_not_block_another_edit(self) -> None:
        configure_inventory(self.tenant, po_approval_tiers=self.tiers(None))
        Role.objects.filter(pk=self.role.pk).update(deleted_at=timezone.now())

        response = self.patch_settings(stock_requests_need_approval=True)

        self.assertEqual(response.status_code, 200, response.content)

    def test_bad_number_pattern_is_refused(self) -> None:
        for field in ("asset_tag_pattern", "po_no_pattern"):
            with self.subTest(field):
                self.assert_refused(self.patch_settings(**{field: "NO-SEQUENCE-{year}"}), field)
                accepted = self.patch_settings(**{field: "OK-{seq:04d}"})
                self.assertEqual(accepted.status_code, 200, accepted.content)

    def test_the_default_expense_category_must_be_live(self) -> None:
        live = expense_category(self.tenant)
        cases = {
            "deleted": expense_category(self.tenant, deleted_at=timezone.now()).pk,
            "inactive": expense_category(self.tenant, is_active=False).pk,
            "unknown": uuid.uuid4(),
        }
        for name, category_id in cases.items():
            with self.subTest(name):
                self.assert_refused(
                    self.patch_settings(default_expense_category_id=str(category_id)),
                    "default_expense_category_id",
                )

        self.patch_settings(default_expense_category_id=str(live.pk))
        self.assertEqual(self.read()["default_expense_category_id"], str(live.pk))
        self.patch_settings(default_expense_category_id=None)
        self.assertIsNone(self.read()["default_expense_category_id"])

    def test_a_change_is_audited_with_the_effective_values(self) -> None:
        self.patch_settings(po_auto_approve_limit="250")

        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(
                action="update", resource_type="tenancy.tenantsettings", actor=self.user
            )
        self.assertEqual(entry.before, DEFAULTS)
        self.assertEqual(entry.after, {**DEFAULTS, "po_auto_approve_limit": "250.00"})


class InventorySettingsAccessTests(InventoryAPITestCase):
    def test_settings_need_their_view_and_update_keys(self) -> None:
        self.assertEqual(self.client.get(SETTINGS_URL).status_code, 403)

        self.allow("inventory.setting.view")
        self.assertEqual(self.client.get(SETTINGS_URL).status_code, 200)
        self.assertEqual(self.patch_settings(stock_requests_need_approval=True).status_code, 403)

        self.allow("inventory.setting.update")
        self.assertEqual(self.patch_settings(stock_requests_need_approval=True).status_code, 200)

    def test_the_default_roles_a_school_admin_edits_and_a_store_keeper_only_reads(self) -> None:
        for slug, patch_status in (("school_admin", 200), ("store_keeper", 403)):
            with self.subTest(slug):
                user = UserFactory(tenant=self.tenant)
                grant_default_role(user, slug)
                authenticate(self.client, user)

                self.assertEqual(self.client.get(SETTINGS_URL).status_code, 200)
                response = self.patch_settings(stock_requests_need_approval=True)
                self.assertEqual(response.status_code, patch_status, response.content)

    def test_a_school_without_the_module_is_refused(self) -> None:
        self.allow_everything()
        disable_feature(self.tenant, "module.inventory")

        response = self.client.get(SETTINGS_URL)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")
