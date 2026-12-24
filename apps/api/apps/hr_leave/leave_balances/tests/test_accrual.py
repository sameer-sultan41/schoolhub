"""Accrual and the balance row: proration, rounding, idempotency, policy re-pointing.

Dates are fixed, never today: the year is passed in and `as_of` named, so a test does not
depend on the day CI runs.
"""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.attendance.models import AccrualFrequency, LeaveBalance
from apps.hr_leave.leave_balances import services
from apps.hr_leave.leave_balances.accrual import accrued_days, round_down_to_half
from apps.hr_leave.leave_year import LeaveYear
from apps.hr_leave.tests.base import KARACHI, HrAPITestCase
from apps.hr_leave.tests.factories import (
    LeavePolicyFactory,
    LeaveTypeFactory,
    StaffFactory,
    configure_hr,
)
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_context

# 2026-07-01 .. 2027-06-30, a 365-day year.
YEAR = LeaveYear(datetime.date(2026, 7, 1), datetime.date(2027, 6, 30))
# 2028 is a leap year: 366 days, so the second half (2 July onwards, 183 days) is exactly half.
LEAP_YEAR = LeaveYear(datetime.date(2028, 1, 1), datetime.date(2028, 12, 31))
NOVEMBER_30 = datetime.date(2026, 11, 30)


class AccrualTestCase(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        configure_hr(self.tenant, leave_year={"basis": "fiscal", "start_month": 7})
        with tenant_context(self.tenant.id):
            self.leave_type = LeaveTypeFactory(tenant=self.tenant)

    def make_policy(self, **kwargs):
        with tenant_context(self.tenant.id):
            return LeavePolicyFactory(tenant=self.tenant, leave_type=self.leave_type, **kwargs)

    def open_balance(self, staff=None, *, year=YEAR, as_of=NOVEMBER_30) -> LeaveBalance:
        with tenant_context(self.tenant.id):
            return services.get_or_open_balance(
                staff=staff or self.staff,
                leave_type=self.leave_type,
                year=year,
                actor_id=None,
                as_of=as_of,
            )

    def sweep(self, today=NOVEMBER_30) -> int:
        return services.accrue_tenant_balances(tenant_id=self.tenant.id, today=today)

    def balances(self) -> list[LeaveBalance]:
        with tenant_context(self.tenant.id):
            return list(LeaveBalance.objects.alive().order_by("created_at"))


class AccruedDaysTests(AccrualTestCase):
    def test_annual_accrual_prorates_mid_year_joiner(self) -> None:
        """Quota 12, 2028 (366 days), joined 2028-07-02 (183 days left): 12 x 183/366 = 6.0."""
        self.make_policy(annual_quota_days=Decimal("12.0"))
        with tenant_context(self.tenant.id):
            joiner = StaffFactory(
                tenant=self.tenant, campus=self.campus, joining_date=datetime.date(2028, 7, 2)
            )

        balance = self.open_balance(joiner, year=LEAP_YEAR, as_of=datetime.date(2028, 7, 2))

        self.assertEqual(balance.entitled_days, Decimal("6.0"))

    def test_annual_accrual_gives_the_full_quota_to_an_earlier_joiner(self) -> None:
        self.make_policy(annual_quota_days=Decimal("12.0"))

        self.assertEqual(self.open_balance().entitled_days, Decimal("12.0"))

    def test_annual_accrual_is_zero_before_joining(self) -> None:
        policy = self.make_policy(annual_quota_days=Decimal("12.0"))
        with tenant_context(self.tenant.id):
            future = StaffFactory(
                tenant=self.tenant, campus=self.campus, joining_date=datetime.date(2027, 8, 1)
            )

        self.assertEqual(
            accrued_days(policy=policy, staff=future, year=YEAR, as_of=NOVEMBER_30), Decimal("0.0")
        )

    def test_monthly_accrual_rounds_down_to_half(self) -> None:
        """Quota 10, five months (July to November) = 4.1666...; rounded down to 4.0."""
        self.make_policy(
            annual_quota_days=Decimal("10.0"), accrual_frequency=AccrualFrequency.MONTHLY
        )

        self.assertEqual(self.open_balance(as_of=NOVEMBER_30).entitled_days, Decimal("4.0"))

    def test_monthly_accrual_counts_from_the_joining_date(self) -> None:
        policy = self.make_policy(
            annual_quota_days=Decimal("12.0"), accrual_frequency=AccrualFrequency.MONTHLY
        )
        with tenant_context(self.tenant.id):
            joiner = StaffFactory(
                tenant=self.tenant, campus=self.campus, joining_date=datetime.date(2026, 9, 15)
            )

        # 15 September to 14 November is two completed months: 12 x 2/12.
        accrued = accrued_days(
            policy=policy, staff=joiner, year=YEAR, as_of=datetime.date(2026, 11, 14)
        )

        self.assertEqual(accrued, Decimal("2.0"))

    def test_round_down_to_half(self) -> None:
        for raw, expected in (
            (Decimal("4.1666"), "4.0"),
            (Decimal("4.5"), "4.5"),
            (Decimal("4.99"), "4.5"),
            (Decimal("0.49"), "0.0"),
        ):
            with self.subTest(raw=raw):
                self.assertEqual(round_down_to_half(raw), Decimal(expected))


class AccrualSweepTests(AccrualTestCase):
    def test_accrual_rerun_is_idempotent(self) -> None:
        self.make_policy(annual_quota_days=Decimal("12.0"))

        first = self.sweep()
        after_first = [(b.pk, b.entitled_days, b.adjustment_days) for b in self.balances()]
        second = self.sweep()
        after_second = [(b.pk, b.entitled_days, b.adjustment_days) for b in self.balances()]

        self.assertEqual((first, second), (1, 1))
        self.assertEqual(len(after_first), 1)
        self.assertEqual(after_first, after_second)
        self.assertEqual(after_first[0][1], Decimal("12.0"))

    def test_accrual_keeps_adjustment_days(self) -> None:
        self.make_policy(annual_quota_days=Decimal("12.0"))
        self.sweep()
        with tenant_context(self.tenant.id):
            balance = LeaveBalance.objects.get()
            services.adjust_balance(
                balance=balance, delta=Decimal("2.0"), reason="Carried over", actor=self.user
            )

        self.sweep()

        (balance,) = self.balances()
        self.assertEqual(balance.adjustment_days, Decimal("2.0"))
        self.assertEqual(balance.entitled_days, Decimal("14.0"))

    def test_accrual_skips_a_type_no_policy_covers(self) -> None:
        # No policy exists for the type: nothing to open a balance against, and no error.
        self.assertEqual(self.sweep(), 0)
        self.assertEqual(self.balances(), [])

    def test_accrual_skips_staff_who_have_left(self) -> None:
        self.make_policy(annual_quota_days=Decimal("12.0"))
        with tenant_context(self.tenant.id):
            StaffFactory(tenant=self.tenant, campus=self.campus, employment_status="resigned")

        self.assertEqual(self.sweep(), 1)

    def test_the_sweep_opens_the_year_of_the_school_date_not_the_utc_date(self) -> None:
        """02:00 on 1 July in Karachi is still 30 June in UTC: the new year has begun there."""
        self.make_policy(annual_quota_days=Decimal("12.0"))

        with self.school_clock(datetime.datetime(2026, 7, 1, 2, 0, tzinfo=KARACHI)):
            touched = services.accrue_tenant_balances(tenant_id=self.tenant.id)

        self.assertEqual(touched, 1)
        self.assertEqual({b.period_start for b in self.balances()}, {YEAR.start})

    def test_accrual_without_a_leave_year_does_nothing(self) -> None:
        # The session basis with no session covering the day: no year to open.
        configure_hr(self.tenant, leave_year={"basis": "session"})
        self.make_policy(annual_quota_days=Decimal("12.0"))

        self.assertEqual(self.sweep(), 0)


class PolicyVersionChangeTests(AccrualTestCase):
    def test_policy_version_change_keeps_single_balance_and_holds(self) -> None:
        """A new policy version re-points the one balance; holds stay and nothing is doubled."""
        self.make_policy(
            name="v1",
            annual_quota_days=Decimal("12.0"),
            effective_from=datetime.date(2020, 1, 1),
            effective_to=datetime.date(2026, 12, 31),
        )
        v2 = self.make_policy(
            name="v2",
            annual_quota_days=Decimal("18.0"),
            effective_from=datetime.date(2027, 1, 1),
        )
        opened = self.open_balance(as_of=NOVEMBER_30)
        with tenant_context(self.tenant.id):
            LeaveBalance.objects.filter(pk=opened.pk).update(
                used_days=Decimal("1.0"), pending_days=Decimal("2.0")
            )

        reopened = self.open_balance(as_of=datetime.date(2027, 2, 1))

        (only,) = self.balances()
        self.assertEqual(reopened.pk, opened.pk)
        self.assertEqual(only.pk, opened.pk)
        self.assertEqual(only.leave_policy_id, v2.pk)
        self.assertEqual(only.entitled_days, Decimal("18.0"))
        self.assertEqual((only.used_days, only.pending_days), (Decimal("1.0"), Decimal("2.0")))
        self.assertEqual(services.available_days(only), Decimal("15.0"))


class LockingTests(AccrualTestCase):
    def test_balance_locks_leave_the_shared_leave_type_row_alone(self) -> None:
        """`FOR UPDATE` must name the balance table only: locking the school-wide
        `leave_types` row would serialise every staff member's balance."""
        self.make_policy(annual_quota_days=Decimal("12.0"))

        with tenant_context(self.tenant.id), CaptureQueriesContext(connection) as queries:
            balance = services.get_or_open_balance(
                staff=self.staff,
                leave_type=self.leave_type,
                year=YEAR,
                actor_id=None,
                as_of=NOVEMBER_30,
            )
            services.adjust_balance(
                balance=balance, delta=Decimal("1.0"), reason="Fix", actor=self.user
            )

        locking = [q["sql"] for q in queries if "FOR UPDATE" in q["sql"]]
        self.assertGreaterEqual(len(locking), 2)
        for sql in locking:
            self.assertTrue(sql.rstrip().endswith('FOR UPDATE OF "leave_balances"'), sql)

    def test_adjust_refuses_a_total_that_does_not_fit_the_column(self) -> None:
        self.make_policy(annual_quota_days=Decimal("12.0"))
        balance = self.open_balance()
        with tenant_context(self.tenant.id):
            LeaveBalance.objects.filter(pk=balance.pk).update(adjustment_days=Decimal("999.5"))
            balance.refresh_from_db()

            with self.assertRaises(DomainRuleViolation):
                services.adjust_balance(
                    balance=balance, delta=Decimal("1.0"), reason="Too much", actor=self.user
                )
            self.assertEqual(
                LeaveBalance.objects.get(pk=balance.pk).adjustment_days, Decimal("999.5")
            )
