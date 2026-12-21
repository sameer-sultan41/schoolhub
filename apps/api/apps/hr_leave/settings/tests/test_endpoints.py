"""`/hr-settings`, the module gates, and the leave-balance CHECKs (Task A1)."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal

from django.db import IntegrityError, connection, transaction
from django.db.models import F
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from apps.attendance.models import LeaveAppliesTo, LeaveBalance
from apps.hr_leave.features import ATTENDANCE_NEEDED, attendance_disable_refusal
from apps.hr_leave.settings import services
from apps.hr_leave.tests.base import HrAPITestCase
from apps.hr_leave.tests.factories import (
    LeaveBalanceFactory,
    LeavePolicyFactory,
    LeaveTypeFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    configure_hr,
    disable_feature,
    enable_feature,
    grant,
)
from core.rbac.models import Role
from core.rbac.registry import registry
from core.tenancy.context import TENANT_GUC, tenant_context
from core.tenancy.features import (
    disable_refusal,
    invalidate_feature_cache,
    is_feature_enabled,
)
from core.tenancy.models import TenantSettings

SETTINGS = "/api/v1/hr-settings"
CHAIN = [{"kind": "reports_to"}, {"kind": "any"}]
VIEW = "school.settings.view"
UPDATE = "school.settings.update"


class HrSettingsTests(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, UPDATE)

    def stored(self) -> dict:
        with tenant_context(self.tenant.id):
            row = TenantSettings.objects.filter(tenant=self.tenant).first()
            return row.hr if row is not None else {}

    def test_the_defaults_are_read_when_nothing_is_configured(self) -> None:
        response = self.client.get(SETTINGS)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(
            response.json()["data"],
            {
                "leave_year": {"basis": "session", "start_month": 7},
                "default_leave_approval_chain": [{"kind": "any"}],
                "escalation_days": services.DEFAULT_ESCALATION_DAYS,
                "coverage_min_ratio": services.DEFAULT_COVERAGE_MIN_RATIO,
                "anomaly_rules": {},
                "leave_year_locked": False,
            },
        )

    def test_hr_settings_patch_merges_and_rejects_start_month_13(self) -> None:
        configure_hr(self.tenant, employee_number_pattern="EMP-{seq}")

        first = self.client.patch(
            SETTINGS, {"leave_year": {"basis": "fiscal"}, "escalation_days": 5}, format="json"
        )
        second = self.client.patch(SETTINGS, {"leave_year": {"start_month": 9}}, format="json")
        rejected = self.client.patch(SETTINGS, {"leave_year": {"start_month": 13}}, format="json")

        self.assertEqual(first.status_code, status.HTTP_200_OK, first.json())
        self.assertEqual(second.status_code, status.HTTP_200_OK, second.json())
        self.assertEqual(second.json()["data"]["leave_year"], {"basis": "fiscal", "start_month": 9})
        self.assertEqual(second.json()["data"]["escalation_days"], 5)
        self.assertEqual(rejected.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertTrue(any("start_month" in field for field in self.field_errors(rejected)))
        stored = self.stored()
        self.assertEqual(stored["leave_year"], {"basis": "fiscal", "start_month": 9})
        self.assertEqual(stored["employee_number_pattern"], "EMP-{seq}")
        with tenant_context(self.tenant.id):
            self.assertEqual(services.hr_settings().leave_year_start_month, 9)

    def test_a_chain_round_trips_and_null_clears_it(self) -> None:
        with tenant_context(self.tenant.id):
            role = Role.objects.create(tenant=self.tenant, slug="chain-role", name="Chain role")
        chain = [{"kind": "reports_to"}, {"kind": "role", "role_id": str(role.pk)}]

        patched = self.client.patch(
            SETTINGS, {"default_leave_approval_chain": chain}, format="json"
        )
        cleared = self.client.patch(SETTINGS, {"default_leave_approval_chain": None}, format="json")

        self.assertEqual(patched.status_code, status.HTTP_200_OK, patched.json())
        self.assertEqual(patched.json()["data"]["default_leave_approval_chain"], chain)
        self.assertEqual(cleared.json()["data"]["default_leave_approval_chain"], [{"kind": "any"}])
        self.assertNotIn("default_leave_approval_chain", self.stored())

    def test_a_malformed_chain_is_refused(self) -> None:
        too_long = [{"kind": "any"}] * 6
        for chain in (
            [],
            too_long,
            [{"kind": "role"}],
            [{"kind": "any", "role_id": str(uuid.uuid4())}],
            [{"kind": "role", "role_id": str(uuid.uuid4())}],
        ):
            with self.subTest(chain=chain):
                response = self.client.patch(
                    SETTINGS, {"default_leave_approval_chain": chain}, format="json"
                )

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertNotIn("default_leave_approval_chain", self.stored())

    def test_bounds_on_the_numbers(self) -> None:
        for body in (
            {"escalation_days": 0},
            {"coverage_min_ratio": 0},
            {"coverage_min_ratio": 1.5},
        ):
            with self.subTest(body=body):
                response = self.client.patch(SETTINGS, body, format="json")

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_a_malformed_stored_value_reads_as_its_default(self) -> None:
        configure_hr(
            self.tenant,
            leave_year={"basis": "lunar", "start_month": 13},
            escalation_days=0,
            coverage_min_ratio="most",
            default_leave_approval_chain=[{"kind": "bogus"}],
        )

        with tenant_context(self.tenant.id):
            config = services.hr_settings()

        self.assertEqual(config, services.HrSettings())

    def make_balance_ending(self, period_end: datetime.date) -> None:
        with tenant_context(self.tenant.id):
            leave_type = LeaveTypeFactory(tenant=self.tenant)
            LeaveBalanceFactory(
                tenant=self.tenant,
                staff=self.staff,
                leave_type=leave_type,
                leave_policy=LeavePolicyFactory(tenant=self.tenant, leave_type=leave_type),
                period_start=period_end - datetime.timedelta(days=364),
                period_end=period_end,
            )

    def change_leave_year(self):
        return self.client.patch(
            SETTINGS, {"leave_year": {"basis": "fiscal", "start_month": 1}}, format="json"
        )

    def test_the_leave_year_is_locked_once_a_current_balance_exists(self) -> None:
        self.make_balance_ending(timezone.localdate() + datetime.timedelta(days=30))

        response = self.change_leave_year()

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertIn("leave_year", self.field_errors(response))
        self.assertIn("Contact support", response.json()["error"]["message"])
        self.assertNotIn("leave_year", self.stored())

    def test_the_leave_year_stays_locked_after_every_balance_year_has_ended(self) -> None:
        self.make_balance_ending(timezone.localdate() - datetime.timedelta(days=1))

        response = self.change_leave_year()

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertNotIn("leave_year", self.stored())

    def test_the_leave_year_can_be_set_before_the_first_balance_opens(self) -> None:
        response = self.change_leave_year()

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.stored()["leave_year"], {"basis": "fiscal", "start_month": 1})

    def test_other_keys_still_change_once_balances_exist(self) -> None:
        self.make_balance_ending(timezone.localdate() + datetime.timedelta(days=30))

        response = self.client.patch(
            SETTINGS,
            {"leave_year": {"basis": "session"}, "escalation_days": 6},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.stored()["escalation_days"], 6)

    def test_the_fiscal_start_month_alone_is_locked_once_balances_exist(self) -> None:
        configure_hr(self.tenant, leave_year={"basis": "fiscal", "start_month": 7})
        self.make_balance_ending(timezone.localdate() + datetime.timedelta(days=30))

        response = self.client.patch(SETTINGS, {"leave_year": {"start_month": 1}}, format="json")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.stored()["leave_year"], {"basis": "fiscal", "start_month": 7})

    def test_a_start_month_on_the_session_basis_is_no_rule_change(self) -> None:
        """On the session basis the start month decides nothing, so it is not locked."""
        self.make_balance_ending(timezone.localdate() + datetime.timedelta(days=30))

        response = self.client.patch(
            SETTINGS, {"leave_year": {"basis": "session", "start_month": 3}}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

    def test_the_read_says_whether_the_leave_year_is_locked(self) -> None:
        before = self.client.get(SETTINGS).json()["data"]["leave_year_locked"]
        self.make_balance_ending(timezone.localdate() + datetime.timedelta(days=30))

        after = self.client.get(SETTINGS).json()["data"]["leave_year_locked"]

        self.assertEqual((before, after), (False, True))

    def test_a_view_only_caller_cannot_patch(self) -> None:
        viewer = self.client_with(VIEW)

        response = viewer.patch(SETTINGS, {"escalation_days": 9}, format="json")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(response.json()["error"]["code"], "permission_denied")

    def client_with(self, *keys: str) -> APIClient:
        user = UserFactory(tenant=self.tenant)
        grant(user, *keys)
        client = APIClient()
        authenticate(client, user)
        return client

    def test_anomaly_thresholds_are_set_merged_and_bounded(self) -> None:
        with tenant_context(self.tenant.id):
            sick = LeaveTypeFactory(tenant=self.tenant)
        configure_hr(self.tenant, anomaly_rules={"sick_leave_type_ids": [str(sick.pk)]})

        set_ = self.client.patch(
            SETTINGS,
            {"anomaly_rules": {"lateness_min_marks": 12, "adjacent_weekend_min_share": 0.5}},
            format="json",
        )
        refused = self.client.patch(
            SETTINGS, {"anomaly_rules": {"pre_holiday_working_days": 0}}, format="json"
        )

        self.assertEqual(set_.status_code, status.HTTP_200_OK, set_.json())
        self.assertEqual(
            set_.json()["data"]["anomaly_rules"],
            {
                "sick_leave_type_ids": [str(sick.pk)],
                "lateness_min_marks": 12,
                "adjacent_weekend_min_share": 0.5,
            },
        )
        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)

    def test_an_absurd_sd_multiplier_is_refused(self) -> None:
        at_max = self.client.patch(
            SETTINGS, {"anomaly_rules": {"lateness_sd_multiplier": 10}}, format="json"
        )
        refused = self.client.patch(
            SETTINGS, {"anomaly_rules": {"lateness_sd_multiplier": 1000}}, format="json"
        )

        self.assertEqual(at_max.status_code, status.HTTP_200_OK, at_max.json())
        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(
            self.client.get(SETTINGS).json()["data"]["anomaly_rules"]["lateness_sd_multiplier"],
            10,
        )

    def test_a_student_only_type_cannot_be_a_sick_type(self) -> None:
        with tenant_context(self.tenant.id):
            student = LeaveTypeFactory(tenant=self.tenant, applies_to=LeaveAppliesTo.STUDENT)
            both = LeaveTypeFactory(tenant=self.tenant, applies_to=LeaveAppliesTo.BOTH)

        refused = self.client.patch(
            SETTINGS, {"anomaly_rules": {"sick_leave_type_ids": [str(student.pk)]}}, format="json"
        )
        accepted = self.client.patch(
            SETTINGS, {"anomaly_rules": {"sick_leave_type_ids": [str(both.pk)]}}, format="json"
        )

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(accepted.status_code, status.HTTP_200_OK, accepted.json())


class RoleTests(HrAPITestCase):
    """Who may PATCH what, with each default role's real keys (`keys_for_role`, L44)."""

    def client_as(self, role: str) -> APIClient:
        user = UserFactory(tenant=self.tenant)
        grant(user, *registry.keys_for_role(role))
        client = APIClient()
        authenticate(client, user)
        return client

    def test_hr_staff_reads_and_changes_the_chain(self) -> None:
        client = self.client_as("hr_staff")

        read = client.get(SETTINGS)
        patched = client.patch(SETTINGS, {"default_leave_approval_chain": CHAIN}, format="json")

        self.assertEqual(read.status_code, status.HTTP_200_OK, read.json())
        self.assertEqual(patched.status_code, status.HTTP_200_OK, patched.json())
        self.assertEqual(patched.json()["data"]["default_leave_approval_chain"], CHAIN)

    def test_hr_staff_cannot_change_the_leave_year(self) -> None:
        response = self.client_as("hr_staff").patch(
            SETTINGS,
            {"leave_year": {"basis": "fiscal"}, "escalation_days": 5},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(response.json()["error"]["code"], "permission_denied")
        with tenant_context(self.tenant.id):
            row = TenantSettings.objects.filter(tenant=self.tenant).first()
        self.assertNotIn("escalation_days", row.hr if row is not None else {})

    def test_hr_staff_cannot_change_the_leave_year_with_a_form_body(self) -> None:
        """A form body has no `leave_year` key, yet a nested serializer could parse one: the
        route takes JSON only, and the check reads validated data (L132)."""
        response = self.client_as("hr_staff").patch(
            SETTINGS,
            "leave_year.basis=fiscal&leave_year.start_month=1",
            content_type="application/x-www-form-urlencoded",
        )

        self.assertIn(
            response.status_code,
            (status.HTTP_403_FORBIDDEN, status.HTTP_415_UNSUPPORTED_MEDIA_TYPE),
        )
        with tenant_context(self.tenant.id):
            row = TenantSettings.objects.filter(tenant=self.tenant).first()
        self.assertNotIn("leave_year", row.hr if row is not None else {})

    def test_hr_staff_may_send_the_unchanged_leave_year_with_a_chain(self) -> None:
        """A whole-object PATCH repeats the stored leave year; only a change needs the key."""
        response = self.client_as("hr_staff").patch(
            SETTINGS,
            {
                "leave_year": {"basis": "session", "start_month": 7},
                "default_leave_approval_chain": CHAIN,
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["default_leave_approval_chain"], CHAIN)

    def test_hr_staff_cannot_change_the_fiscal_start_month_alone(self) -> None:
        """On a fiscal basis the start month is part of the rule, so it alone is a change."""
        configure_hr(self.tenant, leave_year={"basis": "fiscal", "start_month": 7})

        response = self.client_as("hr_staff").patch(
            SETTINGS, {"leave_year": {"start_month": 1}}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        with tenant_context(self.tenant.id):
            row = TenantSettings.objects.get(tenant=self.tenant)
        self.assertEqual(row.hr["leave_year"], {"basis": "fiscal", "start_month": 7})

    def test_it_admin_changes_the_chain_with_the_school_key(self) -> None:
        response = self.client_as("it_admin").patch(
            SETTINGS, {"default_leave_approval_chain": CHAIN}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

    def test_a_teacher_cannot_patch(self) -> None:
        response = self.client_as("teacher").patch(
            SETTINGS, {"default_leave_approval_chain": CHAIN}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)


class ModuleGateTests(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, UPDATE)

    def test_hr_routes_403_when_attendance_off(self) -> None:
        disable_feature(self.tenant, "module.attendance")

        response = self.client.get(SETTINGS)

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_hr_routes_403_when_hr_off(self) -> None:
        disable_feature(self.tenant, "module.hr")

        response = self.client.patch(SETTINGS, {"escalation_days": 4}, format="json")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_disabling_attendance_with_hr_on_refused(self) -> None:
        self.assertEqual(disable_refusal("module.attendance", self.tenant.id), ATTENDANCE_NEEDED)

    def test_the_guard_reads_the_target_school_whatever_is_bound(self) -> None:
        """Callers differ: `set_override` binds the target school, but `remove_override` and the
        plan change path (`plan_change_refusal`) call the guard unbound. The HR override is
        RLS-protected, so the guard binds the school it asks about itself (L130); do not remove
        that binding as redundant. It hands back the caller's binding unchanged."""
        other = TenantFactory()
        invalidate_feature_cache()

        with tenant_context(other.pk):
            reason = attendance_disable_refusal(self.tenant.id)
            with connection.cursor() as cursor:
                cursor.execute("SELECT current_setting(%s, true)", [TENANT_GUC])
                bound = cursor.fetchone()[0]

        self.assertEqual(reason, ATTENDANCE_NEEDED)
        self.assertEqual(bound, str(other.pk))

    def test_disabling_attendance_with_hr_off_is_allowed(self) -> None:
        disable_feature(self.tenant, "module.hr")

        self.assertIsNone(disable_refusal("module.attendance", self.tenant.id))
        self.assertIsNone(attendance_disable_refusal(self.tenant.id))

    def test_the_hr_module_defaults_off(self) -> None:
        fresh = TenantFactory()

        self.assertFalse(is_feature_enabled("module.hr", tenant_id=fresh.pk))
        enable_feature(fresh, "module.hr")
        self.assertTrue(is_feature_enabled("module.hr", tenant_id=fresh.pk))


class BalanceConstraintTests(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            leave_type = LeaveTypeFactory(tenant=self.tenant)
            policy = LeavePolicyFactory(tenant=self.tenant, leave_type=leave_type)
            self.balance = LeaveBalanceFactory(
                tenant=self.tenant,
                staff=self.staff,
                leave_type=leave_type,
                leave_policy=policy,
                used_days=Decimal("1.0"),
                pending_days=Decimal("0.5"),
            )
            self.leave_type = leave_type
            self.policy = policy

    def test_balance_counters_cannot_go_negative(self) -> None:
        for column, over in (("pending_days", Decimal("1.0")), ("used_days", Decimal("1.5"))):
            with (
                self.subTest(column=column),
                tenant_context(self.tenant.id),
                self.assertRaises(IntegrityError),
                transaction.atomic(),
            ):
                LeaveBalance.objects.filter(pk=self.balance.pk).update(**{column: F(column) - over})

    def test_one_balance_per_staff_type_and_year(self) -> None:
        with tenant_context(self.tenant.id):
            other_policy = LeavePolicyFactory(tenant=self.tenant, leave_type=self.leave_type)
            with self.assertRaises(IntegrityError), transaction.atomic():
                LeaveBalanceFactory(
                    tenant=self.tenant,
                    staff=self.staff,
                    leave_type=self.leave_type,
                    leave_policy=other_policy,
                )
