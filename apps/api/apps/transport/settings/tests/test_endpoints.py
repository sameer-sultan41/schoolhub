"""`/transport-settings` and its fee head options."""

from __future__ import annotations

import datetime
import uuid

from rest_framework import status

from apps.inventory_assets.tests.factories import expense_category
from apps.transport.settings.services import transport_settings, transport_settings_from
from apps.transport.tests.base import TransportAPITestCase
from apps.transport.tests.factories import (
    FeeHeadFactory,
    TenantFactory,
    disable_feature,
    enable_feature,
    grant_default_role,
    income_account,
)
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

SETTINGS = "/api/v1/transport-settings"
FEE_HEADS = f"{SETTINGS}/fee-heads"
VIEW = "transport.settings.view"
UPDATE = "transport.settings.update"
SCHOOL_UPDATE = "school.settings.update"
EXPENSE_CATEGORIES = f"{SETTINGS}/expense-categories"
DEFAULTS = {
    "part_month": "daily",
    "require_approval": False,
    "fee_head_id": None,
    "default_expense_category_id": None,
    "billing_starts_on": None,
}


class TransportSettingsTests(TransportAPITestCase):
    def head(self, *, tenant=None, **fields):
        tenant = tenant or self.tenant
        with tenant_context(tenant.id):
            return FeeHeadFactory(
                tenant=tenant,
                ledger_account=income_account(tenant),
                **{"category": "transport", **fields},
            )

    def patch(self, body: dict):
        return self.client.patch(SETTINGS, body, format="json")

    def effective(self) -> dict:
        with tenant_context(self.tenant.id):
            config = transport_settings()
        return {
            "part_month": config.part_month,
            "require_approval": config.require_approval,
            "fee_head_id": config.fee_head_id,
            "default_expense_category_id": config.default_expense_category_id,
            "billing_starts_on": config.billing_starts_on,
        }

    def this_month(self) -> datetime.date:
        return self.tenant.local_date().replace(day=1)

    def test_settings_defaults(self) -> None:
        self.allow(VIEW)

        response = self.client.get(SETTINGS)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"], DEFAULTS)

    def test_a_patch_changes_only_the_keys_it_names_and_is_audited(self) -> None:
        self.allow(VIEW, UPDATE)
        head = self.head()

        first = self.patch({"part_month": "full_month"})
        second = self.patch({"fee_head_id": str(head.pk)})

        self.assertEqual(first.status_code, status.HTTP_200_OK, first.json())
        self.assertEqual(second.status_code, status.HTTP_200_OK, second.json())
        expected = {
            "part_month": "full_month",
            "require_approval": False,
            "fee_head_id": str(head.pk),
            "default_expense_category_id": None,
            "billing_starts_on": self.this_month().isoformat(),
        }
        self.assertEqual(self.client.get(SETTINGS).json()["data"], expected)
        with tenant_context(self.tenant.id):
            row = TenantSettings.objects.get()
            audited = AuditLog.objects.filter(resource_id=row.pk, action="update").count()
        self.assertEqual(audited, 2)

    def test_a_null_fee_head_clears_it(self) -> None:
        self.allow(UPDATE)
        self.patch({"fee_head_id": str(self.head().pk)})

        response = self.patch({"fee_head_id": None})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertIsNone(self.effective()["fee_head_id"])

    def test_billing_starts_in_the_month_the_first_fee_head_is_set(self) -> None:
        self.allow(UPDATE)
        self.patch({"part_month": "full_month"})
        self.assertIsNone(self.effective()["billing_starts_on"])

        # A form sends back the empty value it shows.
        self.patch({"fee_head_id": str(self.head().pk), "billing_starts_on": None})

        self.assertEqual(self.effective()["billing_starts_on"], self.this_month())

    def test_billing_start_survives_a_changed_or_cleared_fee_head(self) -> None:
        self.allow(UPDATE)
        self.patch({"fee_head_id": str(self.head().pk), "billing_starts_on": "2026-05-20"})
        first_of_may = datetime.date(2026, 5, 1)
        self.assertEqual(self.effective()["billing_starts_on"], first_of_may)
        with tenant_context(self.tenant.id):
            other = FeeHeadFactory(
                tenant=self.tenant,
                ledger_account=income_account(self.tenant, code="4300"),
                category="transport",
            )

        for head_id in (str(other.pk), None, str(other.pk)):
            with self.subTest(head=head_id):
                self.patch({"fee_head_id": head_id})

                self.assertEqual(self.effective()["billing_starts_on"], first_of_may)

    def test_billing_start_can_be_moved_but_not_removed(self) -> None:
        self.allow(UPDATE)
        self.patch({"fee_head_id": str(self.head().pk)})

        moved = self.patch({"billing_starts_on": "2026-04-30"})
        removed = self.patch({"billing_starts_on": None})

        self.assertEqual(moved.json()["data"]["billing_starts_on"], "2026-04-01")
        self.assertEqual(removed.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(removed), {"billing_starts_on"})
        self.assertEqual(self.effective()["billing_starts_on"], datetime.date(2026, 4, 1))

    def test_a_head_chosen_before_the_setting_existed_reads_as_no_start(self) -> None:
        head = self.head()
        with tenant_context(self.tenant.id):
            TenantSettings.objects.update_or_create(
                tenant=self.tenant, defaults={"transport": {"fee_head_id": str(head.pk)}}
            )
        self.allow(UPDATE)

        self.patch({"part_month": "full_month", "billing_starts_on": None})

        self.assertIsNone(self.effective()["billing_starts_on"])

    def test_fee_head_must_be_active_transport_category(self) -> None:
        self.allow(UPDATE)
        account = {"code": "4100"}
        with tenant_context(self.tenant.id):
            ledger = income_account(self.tenant, **account)
            tuition = FeeHeadFactory(tenant=self.tenant, ledger_account=ledger, category="tuition")
            retired = FeeHeadFactory(
                tenant=self.tenant, ledger_account=ledger, category="transport", is_active=False
            )

        for refused in (tuition.pk, retired.pk, uuid.uuid4()):
            with self.subTest(head=refused):
                response = self.patch({"fee_head_id": str(refused)})

                self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
                self.assertEqual(self.field_errors(response), {"fee_head_id"})
        self.assertIsNone(self.effective()["fee_head_id"])

    def test_other_tenants_fee_head_is_refused(self) -> None:
        self.allow(UPDATE)
        foreign = self.head(tenant=TenantFactory())

        response = self.patch({"fee_head_id": str(foreign.pk)})

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertIsNone(self.effective()["fee_head_id"])

    def test_manager_cannot_change_require_approval(self) -> None:
        grant_default_role(self.user, "transport_manager")

        refused = self.patch({"require_approval": True, "part_month": "full_month"})
        unchanged = self.patch({"require_approval": False, "part_month": "full_month"})

        self.assertEqual(refused.status_code, status.HTTP_403_FORBIDDEN, refused.json())
        self.assertEqual(unchanged.status_code, status.HTTP_200_OK, unchanged.json())
        self.assertFalse(self.effective()["require_approval"])

    def test_a_refused_patch_changes_nothing(self) -> None:
        self.allow(UPDATE)

        self.patch({"require_approval": True, "part_month": "full_month"})

        self.assertEqual(self.effective(), DEFAULTS)

    def test_a_school_settings_holder_changes_require_approval(self) -> None:
        self.allow(UPDATE, SCHOOL_UPDATE)

        response = self.patch({"require_approval": True})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertTrue(self.effective()["require_approval"])

    def test_the_view_key_does_not_allow_a_patch(self) -> None:
        self.allow(VIEW)

        self.assertEqual(
            self.patch({"part_month": "full_month"}).status_code, status.HTTP_403_FORBIDDEN
        )

    def test_module_off_is_403_module_disabled(self) -> None:
        self.allow(VIEW, UPDATE)
        disable_feature(self.tenant, "module.transport")

        for response in (
            self.client.get(SETTINGS),
            self.patch({"part_month": "full_month"}),
            self.client.get(FEE_HEADS),
            self.client.get(EXPENSE_CATEGORIES),
        ):
            self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
            self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_a_form_body_is_refused(self) -> None:
        self.allow(UPDATE, SCHOOL_UPDATE)

        response = self.client.patch(
            SETTINGS,
            "part_month=full_month",
            content_type="application/x-www-form-urlencoded",
        )

        self.assertEqual(response.status_code, status.HTTP_415_UNSUPPORTED_MEDIA_TYPE)
        self.assertEqual(self.effective(), DEFAULTS)

    def test_malformed_stored_values_fall_back_to_the_defaults(self) -> None:
        config = transport_settings_from(
            {
                "part_month": ["daily"],
                "require_approval": "yes",
                "fee_head_id": "not-a-uuid",
                "default_expense_category_id": 7,
                "billing_starts_on": "soon",
            }
        )

        self.assertEqual(config, transport_settings_from({}))

    def test_fee_heads_lists_only_this_schools_active_transport_heads(self) -> None:
        self.allow(VIEW)
        head = self.head(name="Bus fee")
        with tenant_context(self.tenant.id):
            for fields in ({"category": "tuition"}, {"category": "transport", "is_active": False}):
                FeeHeadFactory(tenant=self.tenant, ledger_account=head.ledger_account, **fields)
        self.head(tenant=TenantFactory())

        response = self.client.get(FEE_HEADS)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(
            response.json()["data"], [{"id": str(head.pk), "code": head.code, "name": "Bus fee"}]
        )

    def test_fee_heads_is_empty_while_finance_is_off(self) -> None:
        self.allow(VIEW)
        self.head()
        disable_feature(self.tenant, "module.fees_finance")

        self.assertEqual(self.client.get(FEE_HEADS).json()["data"], [])

    def test_default_expense_category_must_be_this_schools_and_active(self) -> None:
        self.allow(UPDATE)
        inactive = expense_category(self.tenant, is_active=False)
        foreign = expense_category(TenantFactory())

        for refused in (inactive, foreign):
            response = self.patch({"default_expense_category_id": str(refused.pk)})

            self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
            self.assertEqual(self.field_errors(response), {"default_expense_category_id"})
        self.assertIsNone(self.effective()["default_expense_category_id"])

    def test_a_default_category_deactivated_since_does_not_block_another_edit(self) -> None:
        self.allow(UPDATE)
        category = expense_category(self.tenant)
        self.patch({"default_expense_category_id": str(category.pk)})
        with tenant_context(self.tenant.id):
            category.is_active = False
            category.save(update_fields=["is_active"])

        response = self.patch(
            {"default_expense_category_id": str(category.pk), "part_month": "full_month"}
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.effective()["default_expense_category_id"], category.pk)

    def test_expense_categories_are_offered_to_whoever_reads_the_settings(self) -> None:
        category = expense_category(self.tenant, name="Vehicle repairs")
        self.assertEqual(self.client.get(EXPENSE_CATEGORIES).status_code, status.HTTP_403_FORBIDDEN)
        self.allow(VIEW)

        response = self.client.get(EXPENSE_CATEGORIES)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual([row["id"] for row in response.json()["data"]], [str(category.pk)])
        self.assertIs(response.json()["meta"]["finance_enabled"], True)

    def test_an_empty_category_list_says_whether_finance_is_off(self) -> None:
        self.allow(VIEW)

        empty = self.client.get(EXPENSE_CATEGORIES).json()
        disable_feature(self.tenant, "module.fees_finance")
        off = self.client.get(EXPENSE_CATEGORIES).json()

        self.assertEqual(empty["data"], [])
        self.assertIs(empty["meta"]["finance_enabled"], True)
        self.assertEqual(off["data"], [])
        self.assertIs(off["meta"]["finance_enabled"], False)

    def test_another_school_reads_its_own_settings(self) -> None:
        self.allow(VIEW, UPDATE)
        other = TenantFactory()
        enable_feature(other, "module.transport")
        with tenant_context(other.id):
            TenantSettings.objects.update_or_create(
                tenant=other, defaults={"transport": {"part_month": "full_month"}}
            )

        self.assertEqual(self.client.get(SETTINGS).json()["data"], DEFAULTS)
