"""`/leave-balances`: read narrowing, the HR scope, and `:adjust`."""

from __future__ import annotations

import datetime
from decimal import Decimal

from rest_framework import status

from apps.attendance.models import LeaveBalance
from apps.hr_leave.tests.base import HrAPITestCase
from apps.hr_leave.tests.factories import (
    CampusFactory,
    LeaveBalanceFactory,
    LeavePolicyFactory,
    LeaveTypeFactory,
    StaffFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.school_organization.tests.factories import grant_default_role
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.rbac.registry import registry
from core.tenancy.context import tenant_context

URL = "/api/v1/leave-balances"
VIEW = "hr.leave-balance.view"
UPDATE = "hr.leave-balance.update"


class BalanceTestCase(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.leave_type = LeaveTypeFactory(tenant=self.tenant)
            self.policy = LeavePolicyFactory(tenant=self.tenant, leave_type=self.leave_type)

    def make_balance(self, staff=None, leave_type=None, **kwargs) -> LeaveBalance:
        with tenant_context(self.tenant.id):
            return LeaveBalanceFactory(
                tenant=self.tenant,
                staff=staff or self.staff,
                leave_type=leave_type or self.leave_type,
                leave_policy=self.policy,
                **kwargs,
            )

    def make_staff(self, **kwargs):
        kwargs.setdefault("campus", self.campus)
        with tenant_context(self.tenant.id):
            return StaffFactory(tenant=self.tenant, **kwargs)

    def adjust(self, balance, **body):
        return self.client.post(f"{URL}/{balance.pk}:adjust", body, format="json")

    def ids(self, response) -> set[str]:
        return {row["id"] for row in response.json()["data"]}


class AdjustTests(BalanceTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(UPDATE)
        self.balance = self.make_balance()

    def test_adjust_changes_the_entitlement_and_returns_the_balance(self) -> None:
        response = self.adjust(self.balance, delta="2.0", reason="Opening balance")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        data = response.json()["data"]
        self.assertEqual(Decimal(data["adjustment_days"]), Decimal("2.0"))
        self.assertEqual(Decimal(data["entitled_days"]), Decimal("14.0"))
        self.assertEqual(Decimal(data["available_days"]), Decimal("14.0"))

    def test_adjust_down_is_signed(self) -> None:
        response = self.adjust(self.balance, delta="-1.5", reason="Taken in the old system")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(Decimal(response.json()["data"]["entitled_days"]), Decimal("10.5"))

    def test_adjust_requires_reason(self) -> None:
        bodies = ({"delta": "1.0"}, {"delta": "1.0", "reason": ""}, {"delta": "1.0", "reason": " "})
        for body in bodies:
            with self.subTest(body=body):
                response = self.adjust(self.balance, **body)

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertIn("reason", self.field_errors(response))
        with tenant_context(self.tenant.id):
            self.assertEqual(LeaveBalance.objects.get().adjustment_days, Decimal("0.0"))

    def test_adjust_rejects_a_zero_or_non_half_day_change(self) -> None:
        for delta in ("0", "0.0", "0.3", "1.2"):
            with self.subTest(delta=delta):
                response = self.adjust(self.balance, delta=delta, reason="Fix")

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertIn("delta", self.field_errors(response))

    def test_adjust_audits_before_after(self) -> None:
        self.adjust(self.balance, delta="2.0", reason="Opening balance")

        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(resource_id=self.balance.pk, action="adjust")
        self.assertEqual(entry.actor_id, self.user.pk)
        self.assertEqual(Decimal(entry.before["adjustment_days"]), Decimal("0.0"))
        self.assertEqual(Decimal(entry.before["entitled_days"]), Decimal("12.0"))
        self.assertEqual(Decimal(entry.after["adjustment_days"]), Decimal("2.0"))
        self.assertEqual(Decimal(entry.after["entitled_days"]), Decimal("14.0"))
        self.assertEqual(entry.after["reason"], "Opening balance")

    def test_body_names_the_staff_members_user(self) -> None:
        self.allow(VIEW)
        own = self.make_staff(user_id=self.user.pk)
        balance = self.make_balance(staff=own)

        mine = self.client.get(f"{URL}/{balance.pk}").json()["data"]
        unlinked = self.client.get(f"{URL}/{self.balance.pk}").json()["data"]

        self.assertEqual(mine["staff_user_id"], str(self.user.pk))
        self.assertIsNone(unlinked["staff_user_id"])

    def test_hr_cannot_adjust_own_balance(self) -> None:
        own = self.make_staff(user_id=self.user.pk)
        balance = self.make_balance(staff=own)

        response = self.adjust(balance, delta="5.0", reason="Treat myself")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        with tenant_context(self.tenant.id):
            self.assertEqual(LeaveBalance.objects.get(pk=balance.pk).adjustment_days, 0)
            self.assertFalse(AuditLog.objects.filter(resource_id=balance.pk).exists())

    def test_adjusting_needs_the_update_key(self) -> None:
        viewer = UserFactory(tenant=self.tenant)
        grant(viewer, VIEW)
        authenticate(self.client, viewer)

        response = self.adjust(self.balance, delta="1.0", reason="Fix")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_an_hr_user_cannot_adjust_a_balance_outside_their_campus(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        outsider = self.make_balance(staff=self.make_staff(campus=elsewhere))
        hr = UserFactory(tenant=self.tenant)
        grant(hr, UPDATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, hr)

        response = self.adjust(outsider, delta="1.0", reason="Fix")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)


class AdjustmentHistoryTests(BalanceTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(UPDATE)
        self.balance = self.make_balance()

    def history(self, balance):
        return self.client.get(f"{URL}/{balance.pk}/adjustments")

    def test_history_lists_only_this_balances_adjustments_newest_first(self) -> None:
        other = self.make_balance(staff=self.make_staff())
        self.adjust(self.balance, delta="2.0", reason="Opening balance")
        self.adjust(other, delta="1.0", reason="Someone else")
        self.adjust(self.balance, delta="-0.5", reason="Half day taken earlier")
        with tenant_context(self.tenant.id):
            # Another action on the same balance is not an adjustment.
            AuditLog.objects.create(
                tenant=self.tenant,
                action="year-close",
                resource_type=LeaveBalance._meta.label_lower,
                resource_id=self.balance.pk,
            )

        response = self.history(self.balance)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        rows = response.json()["data"]
        self.assertEqual(
            [row["reason"] for row in rows], ["Half day taken earlier", "Opening balance"]
        )
        latest = rows[0]
        self.assertEqual(Decimal(latest["delta"]), Decimal("-0.5"))
        self.assertEqual(Decimal(latest["adjustment_days_before"]), Decimal("2.0"))
        self.assertEqual(Decimal(latest["adjustment_days_after"]), Decimal("1.5"))
        self.assertEqual(Decimal(latest["entitled_days_after"]), Decimal("13.5"))
        self.assertEqual(latest["actor_id"], str(self.user.pk))
        self.assertIsNotNone(latest["actor_name"])
        self.assertEqual(response.json()["meta"]["pagination"]["total_count"], 2)

    def test_history_outside_the_hr_scope_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        outsider = self.make_balance(staff=self.make_staff(campus=elsewhere))
        hr = UserFactory(tenant=self.tenant)
        grant(hr, UPDATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, hr)

        self.assertEqual(self.history(outsider).status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.history(self.balance).status_code, status.HTTP_200_OK)

    def test_history_needs_the_update_key(self) -> None:
        viewer = UserFactory(tenant=self.tenant)
        grant(viewer, VIEW)
        authenticate(self.client, viewer)

        self.assertEqual(self.history(self.balance).status_code, status.HTTP_403_FORBIDDEN)


class ReadScopeTests(BalanceTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.teacher = UserFactory(tenant=self.tenant)
        self.teacher_staff = self.make_staff(user_id=self.teacher.pk)
        self.own_balance = self.make_balance(staff=self.teacher_staff)
        self.other_balance = self.make_balance(staff=self.staff)

    def test_teacher_with_all_scope_sees_only_own_balances(self) -> None:
        """A teacher's real default keys, held at `all` scope (the default), still read only
        their own: the role scope cannot express "own" for every staff role (ADR-0031)."""
        keys = registry.keys_for_role("teacher")
        self.assertIn(VIEW, keys)
        self.assertNotIn(UPDATE, keys)
        grant_default_role(self.teacher, "teacher", scope=RecordScope.ALL)
        authenticate(self.client, self.teacher)

        listed = self.client.get(URL)
        own = self.client.get(f"{URL}/{self.own_balance.pk}")
        other = self.client.get(f"{URL}/{self.other_balance.pk}")
        filtered = self.client.get(URL, {"staff": str(self.staff.pk)})

        self.assertEqual(listed.status_code, status.HTTP_200_OK, listed.json())
        self.assertEqual(self.ids(listed), {str(self.own_balance.pk)})
        self.assertEqual(own.status_code, status.HTTP_200_OK)
        self.assertEqual(other.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.ids(filtered), set())

    def test_a_user_with_no_staff_record_sees_nothing(self) -> None:
        stranger = UserFactory(tenant=self.tenant)
        grant(stranger, VIEW)
        authenticate(self.client, stranger)

        self.assertEqual(self.ids(self.client.get(URL)), set())

    def test_hr_with_all_scope_sees_every_balance(self) -> None:
        self.allow(VIEW, UPDATE)

        self.assertEqual(
            self.ids(self.client.get(URL)),
            {str(self.own_balance.pk), str(self.other_balance.pk)},
        )

    def test_hr_with_campus_scope_sees_only_that_campus(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        outsider = self.make_balance(staff=self.make_staff(campus=elsewhere))
        grant(self.user, VIEW, UPDATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        listed = self.ids(self.client.get(URL))

        self.assertIn(str(self.own_balance.pk), listed)
        self.assertNotIn(str(outsider.pk), listed)
        self.assertEqual(
            self.client.get(f"{URL}/{outsider.pk}").status_code, status.HTTP_404_NOT_FOUND
        )

    def test_a_viewer_with_a_campus_view_role_does_not_widen_hr_scope(self) -> None:
        """HR is scoped by the update key's roles alone, not by an `all` view role."""
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        outsider = self.make_balance(staff=self.make_staff(campus=elsewhere))
        grant(self.user, UPDATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        grant(self.user, VIEW, scope=RecordScope.ALL)

        self.assertNotIn(str(outsider.pk), self.ids(self.client.get(URL)))

    def test_mine_narrows_campus_hr_to_their_own_balances(self) -> None:
        """My leave: HR reads everyone in scope without `mine`, only their own row with it."""
        with tenant_context(self.tenant.id):
            self.staff.user_id = self.user.pk
            self.staff.save(update_fields=["user_id", "updated_at"])
        grant(self.user, VIEW, UPDATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        # The class's names are the teacher's view: here the HR caller is `self.staff`, so
        # `other_balance` is the caller's own row and `own_balance` the teacher's.
        hr_own, teachers = self.other_balance, self.own_balance

        everyone = self.ids(self.client.get(URL))
        mine = self.ids(self.client.get(URL, {"mine": "true"}))
        others = self.ids(self.client.get(URL, {"mine": "false"}))

        self.assertEqual(everyone, {str(hr_own.pk), str(teachers.pk)})
        self.assertEqual(mine, {str(hr_own.pk)})
        self.assertEqual(others, {str(teachers.pk)})

    def test_mine_never_widens_a_teachers_set(self) -> None:
        grant_default_role(self.teacher, "teacher", scope=RecordScope.ALL)
        authenticate(self.client, self.teacher)

        self.assertEqual(
            self.ids(self.client.get(URL, {"mine": "true"})), {str(self.own_balance.pk)}
        )
        self.assertEqual(self.ids(self.client.get(URL, {"mine": "false"})), set())

    def test_the_list_filters_by_staff_type_and_year(self) -> None:
        self.allow(VIEW, UPDATE)
        with tenant_context(self.tenant.id):
            other_type = LeaveTypeFactory(tenant=self.tenant)
        typed = self.make_balance(staff=self.staff, leave_type=other_type)
        last_year = self.make_balance(
            staff=self.staff,
            period_start=datetime.date(2025, 7, 1),
            period_end=datetime.date(2026, 6, 30),
        )

        by_staff = self.ids(self.client.get(URL, {"staff": str(self.staff.pk)}))
        by_type = self.ids(self.client.get(URL, {"leave_type": str(other_type.pk)}))
        by_year = self.ids(self.client.get(URL, {"year": 2025}))

        self.assertEqual(by_staff, {str(self.other_balance.pk), str(typed.pk), str(last_year.pk)})
        self.assertEqual(by_type, {str(typed.pk)})
        self.assertEqual(by_year, {str(last_year.pk)})
