"""Year close: the carry rule, idempotency, deferral, the sweep, and `:year-close`.

Years are fixed dates on a fiscal basis (July start), never today, so a test does not depend
on the day CI runs. The ended year is 2025-07-01 to 2026-06-30 and the next one follows it.
The policy is annual with a quota of 12, so the entitlement recomputed at close is always 12
and a test sets only what it is about: `used_days`, `pending_days` and the cap.
"""

from __future__ import annotations

import datetime
from decimal import Decimal
from unittest import mock

from django.db import connection, transaction
from rest_framework import status

from apps.attendance.models import LeaveBalance
from apps.hr_leave.leave_balances import services, year_close
from apps.hr_leave.leave_balances.year_close import (
    NO_NEXT_SESSION,
    close_tenant_ended_years,
    close_year,
    close_year_for_balance,
    unclosed_years,
)
from apps.hr_leave.leave_year import LeaveYear
from apps.hr_leave.tests.base import KARACHI, HrAPITestCase
from apps.hr_leave.tests.factories import (
    AcademicSessionFactory,
    LeaveBalanceFactory,
    LeavePolicyFactory,
    LeaveTypeFactory,
    StaffFactory,
    UserFactory,
    authenticate,
    configure_hr,
)
from core.jobs.models import BackgroundJob
from core.jobs.tests.base import run_on_commit
from core.notifications.models import Notification
from core.tenancy.context import tenant_context

URL = "/api/v1/leave-balances:year-close"
UPDATE = "hr.leave-balance.update"
VIEW = "hr.leave-balance.view"

YEAR = LeaveYear(datetime.date(2025, 7, 1), datetime.date(2026, 6, 30))
NEXT_YEAR = LeaveYear(datetime.date(2026, 7, 1), datetime.date(2027, 6, 30))
AFTER_NEXT_YEAR_STARTS = datetime.date(2027, 3, 1)


class YearCloseTestCase(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        configure_hr(self.tenant, leave_year={"basis": "fiscal", "start_month": 7})
        self.allow(UPDATE)
        with tenant_context(self.tenant.id):
            self.leave_type = LeaveTypeFactory(tenant=self.tenant)
            # Joined before the year, so the annual accrual is the whole quota.
            self.person = StaffFactory(
                tenant=self.tenant, campus=self.campus, joining_date=datetime.date(2020, 1, 1)
            )

    def make_policy(self, cap: str = "5.0"):
        with tenant_context(self.tenant.id):
            return LeavePolicyFactory(
                tenant=self.tenant,
                leave_type=self.leave_type,
                annual_quota_days=Decimal("12.0"),
                carry_forward_max_days=Decimal(cap),
            )

    def make_balance(self, policy, *, year: LeaveYear = YEAR, **kwargs) -> LeaveBalance:
        kwargs.setdefault("staff", self.person)
        with tenant_context(self.tenant.id):
            return LeaveBalanceFactory(
                tenant=self.tenant,
                leave_type=self.leave_type,
                leave_policy=policy,
                period_start=year.start,
                period_end=year.end,
                **kwargs,
            )

    def close(self, year: LeaveYear = YEAR, **kwargs):
        return close_year(tenant_id=self.tenant.id, year=year, actor_id=None, **kwargs)

    def next_balances(self) -> list[LeaveBalance]:
        with tenant_context(self.tenant.id):
            return list(
                LeaveBalance.objects.alive().filter(period_start=NEXT_YEAR.start).order_by("pk")
            )

    def notices(self, user=None) -> list[Notification]:
        with tenant_context(self.tenant.id):
            recipient = user or self.user
            return list(
                Notification.objects.filter(event_key="hr.year-close", user_id=recipient.pk)
            )


class CarryRuleTests(YearCloseTestCase):
    def test_year_close_caps_carry_forward(self) -> None:
        """Quota 12, used 4: 8 unused, the cap is 5, so 5 carry."""
        self.make_balance(self.make_policy(cap="5.0"), used_days=Decimal("4.0"))

        result = self.close()

        (new,) = self.next_balances()
        self.assertEqual(new.carried_forward_days, Decimal("5.0"))
        self.assertEqual((result.closed, result.carried_total), (1, Decimal("5.0")))

    def test_year_close_reserves_pending_days(self) -> None:
        """Quota 12, used 2, pending 3: 7 unused, under the cap of 10, so 7 carry (not 10)."""
        self.make_balance(
            self.make_policy(cap="10.0"), used_days=Decimal("2.0"), pending_days=Decimal("3.0")
        )

        self.close()

        (new,) = self.next_balances()
        self.assertEqual(new.carried_forward_days, Decimal("7.0"))
        with tenant_context(self.tenant.id):
            old = LeaveBalance.objects.get(period_start=YEAR.start)
        self.assertEqual(old.pending_days, Decimal("3.0"))

    def test_year_close_recomputes_the_ended_year_first(self) -> None:
        """A balance left short by a missed accrual tick is topped up before the carry is read."""
        self.make_balance(self.make_policy(cap="20.0"), entitled_days=Decimal("11.0"))

        self.close()

        (new,) = self.next_balances()
        self.assertEqual(new.carried_forward_days, Decimal("12.0"))

    def test_year_close_is_idempotent_and_keeps_adjustments(self) -> None:
        self.make_balance(self.make_policy(cap="5.0"), used_days=Decimal("4.0"))
        self.close()
        (new,) = self.next_balances()
        with tenant_context(self.tenant.id):
            services.adjust_balance(
                balance=LeaveBalance.objects.get(pk=new.pk),
                delta=Decimal("2.0"),
                reason="Opening balance",
                actor=self.user,
            )

        again = self.close()

        (after,) = self.next_balances()
        self.assertEqual(after.pk, new.pk)
        self.assertEqual(after.carried_forward_days, Decimal("5.0"))
        self.assertEqual(after.adjustment_days, Decimal("2.0"))
        self.assertEqual(after.entitled_days, Decimal("14.0"))
        self.assertEqual((again.closed, again.carried_total), (1, Decimal("5.0")))

    def test_year_close_flags_overdrawn_new_year_without_raising_carry(self) -> None:
        """Next year already holds 20 used against 12 + 5: 3 over, and the carry stays 5."""
        policy = self.make_policy(cap="5.0")
        self.make_balance(policy, used_days=Decimal("4.0"))
        self.make_balance(policy, year=NEXT_YEAR, used_days=Decimal("20.0"))

        result = self.close()

        (new,) = self.next_balances()
        self.assertEqual(new.carried_forward_days, Decimal("5.0"))
        (flag,) = result.overdrawn
        self.assertEqual((flag.balance_id, flag.shortfall), (new.pk, Decimal("3.0")))
        # The job result carries ids and counts, never a name (a campus-scoped caller reads it).
        self.assertEqual(
            result.as_payload()["overdrawn"],
            [
                {
                    "balance_id": str(new.pk),
                    "leave_type_name": self.leave_type.name,
                    "shortfall": str(flag.shortfall),
                }
            ],
        )
        (notice,) = self.notices()
        self.assertIn("1 balance(s) in the new year are overdrawn", notice.body)
        self.assertNotIn(self.person.full_name, notice.body)

    def test_late_rejection_of_old_year_request_reruns_close_for_that_balance(self) -> None:
        """Request endpoints arrive in PR B, so the rejection is simulated: the hold is
        released on the old balance directly, then the function PR B calls is run."""
        old = self.make_balance(
            self.make_policy(cap="10.0"), used_days=Decimal("2.0"), pending_days=Decimal("3.0")
        )
        self.close()
        self.assertEqual(self.next_balances()[0].carried_forward_days, Decimal("7.0"))
        with tenant_context(self.tenant.id):
            LeaveBalance.objects.filter(pk=old.pk).update(pending_days=Decimal("0.0"))

        with tenant_context(self.tenant.id), transaction.atomic():
            result = close_year_for_balance(
                balance=LeaveBalance.objects.get(pk=old.pk), actor_id=None
            )

        (new,) = self.next_balances()
        self.assertEqual(new.carried_forward_days, Decimal("10.0"))
        self.assertEqual((result.closed, result.carried_total), (1, Decimal("10.0")))


class FailureIsolationTests(YearCloseTestCase):
    """One person, two balances; a real database error on one of them.

    The error is raised by Postgres, not Python, so it aborts the transaction: only the
    per-balance savepoint lets the other balance still close. Without it the person's whole
    transaction fails and the result is (closed 0, failed 2), whichever balance runs first.
    """

    def setUp(self) -> None:
        super().setUp()
        self.make_balance(self.make_policy(cap="5.0"), used_days=Decimal("4.0"))
        with tenant_context(self.tenant.id):
            other_type = LeaveTypeFactory(tenant=self.tenant)
            LeaveBalanceFactory(
                tenant=self.tenant,
                staff=self.person,
                leave_type=other_type,
                leave_policy=LeavePolicyFactory(
                    tenant=self.tenant, leave_type=other_type, carry_forward_max_days=Decimal("5")
                ),
                period_start=YEAR.start,
                period_end=YEAR.end,
            )
            # The order `close_year` processes them in.
            ended = LeaveBalance.objects.filter(period_start=YEAR.start)
            self.first, self.second = ended.order_by("pk")

    def close_failing(self, *failing):
        real = year_close._close_balance
        failing_ids = {balance.pk for balance in failing}

        def close_balance(balance_id, **kwargs):
            if balance_id in failing_ids:
                with connection.cursor() as cursor:
                    cursor.execute("SELECT 1/0")
            return real(balance_id, **kwargs)

        with mock.patch.object(year_close, "_close_balance", side_effect=close_balance):
            return self.close(routine=True)

    def assert_only_closed(self, balance: LeaveBalance, result) -> None:
        self.assertEqual((result.closed, result.failed), (1, 1))
        (new,) = self.next_balances()
        self.assertEqual(
            (new.leave_type_id, new.carried_forward_days), (balance.leave_type_id, Decimal("5.0"))
        )

    def test_a_failure_on_the_first_balance_still_closes_the_second(self) -> None:
        self.assert_only_closed(self.second, self.close_failing(self.first))

    def test_a_failure_on_the_second_balance_keeps_the_first_closed(self) -> None:
        self.assert_only_closed(self.first, self.close_failing(self.second))

    def test_the_routine_notice_repeats_only_when_the_failed_count_changes(self) -> None:
        self.close_failing(self.first)
        self.close_failing(self.first)
        self.assertEqual(len(self.notices()), 1)

        self.close_failing(self.first, self.second)

        notices = self.notices()
        self.assertEqual(len(notices), 2)
        self.assertTrue(any("2 could not be closed" in notice.body for notice in notices))


class DeferralTests(HrAPITestCase):
    """The default `session` basis, with no session after the ended one."""

    def setUp(self) -> None:
        super().setUp()
        self.allow(UPDATE)
        with tenant_context(self.tenant.id):
            AcademicSessionFactory(tenant=self.tenant, start_date=YEAR.start, end_date=YEAR.end)
            leave_type = LeaveTypeFactory(tenant=self.tenant)
            policy = LeavePolicyFactory(
                tenant=self.tenant, leave_type=leave_type, carry_forward_max_days=Decimal("5.0")
            )
            LeaveBalanceFactory(
                tenant=self.tenant,
                staff=self.staff,
                leave_type=leave_type,
                leave_policy=policy,
                period_start=YEAR.start,
                period_end=YEAR.end,
            )

    def balance_count(self) -> int:
        with tenant_context(self.tenant.id):
            return LeaveBalance.objects.alive().count()

    def notices(self) -> int:
        with tenant_context(self.tenant.id):
            return Notification.objects.filter(event_key="hr.year-close").count()

    def test_year_close_defers_without_next_session(self) -> None:
        result = close_year(tenant_id=self.tenant.id, year=YEAR, actor_id=None)

        self.assertEqual(result.deferred_reason, NO_NEXT_SESSION)
        self.assertEqual(result.closed, 0)
        self.assertEqual(self.balance_count(), 1)
        self.assertEqual(self.notices(), 1)

    def test_the_sweep_tells_hr_about_a_deferral_once(self) -> None:
        for _ in range(2):
            close_tenant_ended_years(tenant_id=self.tenant.id, today=AFTER_NEXT_YEAR_STARTS)

        self.assertEqual(self.notices(), 1)


class SweepTests(YearCloseTestCase):
    def test_sweep_catches_up_missed_year(self) -> None:
        self.make_balance(self.make_policy(cap="5.0"), used_days=Decimal("4.0"))

        first = close_tenant_ended_years(tenant_id=self.tenant.id, today=AFTER_NEXT_YEAR_STARTS)
        second = close_tenant_ended_years(tenant_id=self.tenant.id, today=AFTER_NEXT_YEAR_STARTS)

        (new,) = self.next_balances()
        self.assertEqual(new.carried_forward_days, Decimal("5.0"))
        # Closed once, then recognised as closed: nothing left to redo.
        self.assertEqual((first, second), (1, 0))

    def test_sweep_treats_an_exited_person_with_unused_days_as_closed(self) -> None:
        """A leaver's balance writes no next-year row, so it must not keep the year unclosed."""
        policy = self.make_policy(cap="5.0")
        with tenant_context(self.tenant.id):
            leaver = StaffFactory(
                tenant=self.tenant,
                campus=self.campus,
                joining_date=datetime.date(2020, 1, 1),
                employment_status="resigned",
            )
        self.make_balance(policy, staff=leaver, used_days=Decimal("4.0"))
        self.make_balance(policy, used_days=Decimal("4.0"))

        first = close_tenant_ended_years(tenant_id=self.tenant.id, today=AFTER_NEXT_YEAR_STARTS)
        with tenant_context(self.tenant.id):
            years = unclosed_years(today=AFTER_NEXT_YEAR_STARTS)

        self.assertEqual(first, 1)
        self.assertEqual(years, [])
        self.assertEqual(len(self.next_balances()), 1)

    def test_sweep_treats_a_person_with_no_next_year_policy_as_closed(self) -> None:
        with tenant_context(self.tenant.id):
            policy = LeavePolicyFactory(
                tenant=self.tenant,
                leave_type=self.leave_type,
                carry_forward_max_days=Decimal("5.0"),
                effective_to=datetime.date(2026, 6, 30),
            )
        self.make_balance(policy, used_days=Decimal("4.0"))

        first = close_tenant_ended_years(tenant_id=self.tenant.id, today=AFTER_NEXT_YEAR_STARTS)
        with tenant_context(self.tenant.id):
            years = unclosed_years(today=AFTER_NEXT_YEAR_STARTS)

        self.assertEqual(first, 0)
        self.assertEqual(years, [])
        self.assertEqual(self.next_balances(), [])

    def test_sweep_closes_a_year_that_ended_on_the_school_date(self) -> None:
        """02:00 on 1 July in Karachi is still 30 June in UTC: the year has ended there."""
        self.make_balance(self.make_policy(cap="5.0"), used_days=Decimal("4.0"))

        with self.school_clock(datetime.datetime(2026, 7, 1, 2, 0, tzinfo=KARACHI)):
            swept = close_tenant_ended_years(tenant_id=self.tenant.id)

        self.assertEqual(swept, 1)
        (new,) = self.next_balances()
        self.assertEqual(new.carried_forward_days, Decimal("5.0"))

    def a_policy_from_august(self) -> LeaveBalance:
        """The ended year's policy stops at its end; the next one starts on 1 August 2026.

        At 02:00 on 1 August in Karachi the UTC date is 31 July, when no policy covers the
        person, so a close on the UTC date writes no next-year balance.
        """
        with tenant_context(self.tenant.id):
            ended = LeavePolicyFactory(
                tenant=self.tenant,
                leave_type=self.leave_type,
                carry_forward_max_days=Decimal("5.0"),
                effective_to=datetime.date(2026, 6, 30),
            )
            LeavePolicyFactory(
                tenant=self.tenant,
                leave_type=self.leave_type,
                annual_quota_days=Decimal("12.0"),
                effective_from=datetime.date(2026, 8, 1),
            )
        return self.make_balance(ended, used_days=Decimal("4.0"))

    def test_close_year_without_today_resolves_the_policy_on_the_school_date(self) -> None:
        self.a_policy_from_august()

        with self.school_clock(datetime.datetime(2026, 8, 1, 2, 0, tzinfo=KARACHI)):
            result = self.close()

        self.assertEqual(result.closed, 1)
        self.assertEqual(len(self.next_balances()), 1)

    def test_a_late_close_without_today_resolves_the_policy_on_the_school_date(self) -> None:
        """`close_year_for_balance` with no ``today`` is the `:year-close` task path."""
        old = self.a_policy_from_august()

        with (
            self.school_clock(datetime.datetime(2026, 8, 1, 2, 0, tzinfo=KARACHI)),
            tenant_context(self.tenant.id),
            transaction.atomic(),
        ):
            result = close_year_for_balance(
                balance=LeaveBalance.objects.get(pk=old.pk), actor_id=None
            )

        self.assertEqual(result.closed, 1)
        self.assertEqual(len(self.next_balances()), 1)

    def test_sweep_ignores_a_year_that_has_not_ended(self) -> None:
        self.make_balance(self.make_policy(), year=NEXT_YEAR, used_days=Decimal("4.0"))

        swept = close_tenant_ended_years(tenant_id=self.tenant.id, today=datetime.date(2026, 12, 1))

        self.assertEqual(swept, 0)
        self.assertEqual(self.next_balances()[0].carried_forward_days, Decimal("0.0"))


class YearCloseEndpointTests(YearCloseTestCase):
    def post(self, year_end="2026-06-30"):
        return self.client.post(URL, {"year_end": year_end}, format="json")

    def test_year_close_returns_202_job(self) -> None:
        self.make_balance(self.make_policy(cap="5.0"), used_days=Decimal("4.0"))

        response = run_on_commit(self, self.post)

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        data = response.json()["data"]
        self.assertEqual(data["status"], "queued")
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=data["job_id"])
        self.assertEqual(job.status, "succeeded")
        self.assertEqual(job.result["closed"], 1)
        self.assertEqual(Decimal(job.result["carried_total"]), Decimal("5.0"))
        self.assertEqual(self.next_balances()[0].carried_forward_days, Decimal("5.0"))

    def test_year_close_notifies_hr_staff(self) -> None:
        self.make_balance(self.make_policy(cap="5.0"), used_days=Decimal("4.0"))
        reader = UserFactory(tenant=self.tenant)
        self.allow(VIEW, user=reader)

        self.close()

        (notice,) = self.notices()
        self.assertEqual(notice.category, "hr")
        self.assertIn("5.0 day(s) carried forward", notice.body)
        self.assertIn("/hr/balances", notice.body)
        self.assertEqual(self.notices(reader), [])

    def test_a_date_that_is_not_a_year_end_is_refused(self) -> None:
        response = self.post("2026-03-31")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertIn("year_end", self.field_errors(response))

    def test_a_year_that_has_not_ended_is_refused(self) -> None:
        response = self.post("2999-06-30")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_the_view_key_alone_cannot_close_a_year(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        self.allow(VIEW, user=reader)
        authenticate(self.client, reader)

        self.assertEqual(self.post().status_code, status.HTTP_403_FORBIDDEN)
