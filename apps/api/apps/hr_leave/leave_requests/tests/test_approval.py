"""The approval chain: who decides each step, skipped steps, HR's reassign, the counters, and
late resolution after a year close (hr-leave.md §7, decisions 2, 3, 4 and 8, ruling 29)."""

from __future__ import annotations

import datetime
from decimal import Decimal
from unittest import mock

from django.db import connection
from rest_framework import status

from apps.attendance.models import ApprovalDecision, LeaveBalance, LeaveStatus
from apps.hr_leave.leave_balances.year_close import close_year_for_balance
from apps.hr_leave.leave_requests.tests.base import APPROVE, CREATE, StaffLeaveAPITestCase
from apps.hr_leave.leave_year import LeaveYear, leave_year_for
from apps.hr_leave.tests.base import KARACHI
from apps.hr_leave.tests.factories import CampusFactory, LeavePolicyFactory, grant
from apps.school_organization.tests.factories import DepartmentFactory
from core.rbac.cache import evict_rbac_caches
from core.rbac.models import RecordScope, UserRole
from core.rbac.registry import registry
from core.tenancy.context import tenant_context

REPORTS_TO = {"kind": "reports_to"}
ANY = {"kind": "any"}


class ChainTests(StaffLeaveAPITestCase):
    def give_manager(self, user):
        with tenant_context(self.tenant.id):
            manager = self.make_staff(user)
            self.staff.reports_to = manager
            self.staff.save(update_fields=["reports_to", "updated_at"])
        return manager

    def test_reports_to_step_skipped_when_no_manager(self) -> None:
        self.set_chain(REPORTS_TO, ANY)

        request = self.submitted()

        self.assertEqual(
            self.steps(request),
            [(1, "reports_to", ApprovalDecision.SKIPPED), (2, "any", ApprovalDecision.PENDING)],
        )
        self.assertEqual(request.current_approval_level, 2)

    def test_every_step_skipped_falls_to_one_any_step(self) -> None:
        self.set_chain(REPORTS_TO)

        request = self.submitted()

        self.assertEqual(
            self.steps(request),
            [(1, "reports_to", ApprovalDecision.SKIPPED), (2, "any", ApprovalDecision.PENDING)],
        )
        self.assertEqual(request.current_approval_level, 2)
        self.assertEqual(self.act(self.approver, request, "approve").status_code, 200)

    def test_manager_with_teacher_role_can_decide_reports_to_step(self) -> None:
        self.set_chain(REPORTS_TO)
        manager_user = self.make_user(*registry.keys_for_role("teacher"))
        self.give_manager(manager_user)
        request = self.submitted()

        queue = self.get(manager_user, awaiting_me="true").json()["data"]
        response = self.act(manager_user, request, "approve")

        self.assertEqual([row["id"] for row in queue], [str(request.pk)])
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(request.pk).status, LeaveStatus.APPROVED)
        balance = self.balance()
        self.assertEqual((balance.pending_days, balance.used_days), (Decimal(0), Decimal("3.0")))

    def test_manager_change_before_step_current_routes_to_new_manager(self) -> None:
        self.set_chain(ANY, REPORTS_TO)
        old_manager = self.make_user(CREATE)
        new_manager = self.make_user(CREATE)
        self.give_manager(old_manager)
        request = self.submitted()
        self.give_manager(new_manager)

        self.assertEqual(self.act(self.approver, request, "approve").status_code, 200)

        with tenant_context(self.tenant.id):
            step = request.approvals.alive().get(level=2)
        self.assertEqual(step.assignee_user_id, new_manager.pk)
        refused = self.act(old_manager, request, "approve")
        self.assertEqual(refused.status_code, status.HTTP_404_NOT_FOUND)
        approved = self.act(new_manager, request, "approve")
        self.assertEqual(approved.status_code, status.HTTP_200_OK, approved.json())
        self.assertEqual(self.reload(request.pk).status, LeaveStatus.APPROVED)

    def test_deactivated_assignee_reassigned_by_hr(self) -> None:
        self.set_chain(REPORTS_TO)
        manager_user = self.make_user(CREATE)
        self.give_manager(manager_user)
        request = self.submitted()
        manager_user.is_active = False
        manager_user.save(update_fields=["is_active"])
        stand_in = self.make_user(CREATE)
        self.make_staff(stand_in)
        no_staff_record = self.make_user(APPROVE, CREATE)

        to_subject = self.act(
            self.hr, request, "reassign", {"assignee_user_id": str(self.user.pk), "reason": "x"}
        )
        to_non_staff = self.act(
            self.hr,
            request,
            "reassign",
            {"assignee_user_id": str(no_staff_record.pk), "reason": "x"},
        )
        reassigned = self.act(
            self.hr,
            request,
            "reassign",
            {"assignee_user_id": str(stand_in.pk), "reason": "Manager left."},
        )

        self.assertEqual(to_subject.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(to_non_staff.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(to_non_staff), {"assignee_user_id"})
        self.assertEqual(reassigned.status_code, status.HTTP_200_OK, reassigned.json())
        with tenant_context(self.tenant.id):
            self.assertEqual(request.approvals.alive().get().assignee_user_id, stand_in.pk)
        approved = self.act(stand_in, request, "approve")
        self.assertEqual(approved.status_code, status.HTTP_200_OK, approved.json())
        self.assertEqual(self.reload(request.pk).status, LeaveStatus.APPROVED)

    def test_role_step_requires_role_and_key(self) -> None:
        with_both = self.make_user()
        role = grant(with_both, APPROVE, CREATE)
        self.set_chain({"kind": "role", "role_id": str(role.pk)})
        # The role, but on another campus: the approve key does not reach this one.
        role_off_campus = self.make_user(CREATE)
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        UserRole.objects.create(
            user=role_off_campus,
            role=role,
            tenant=self.tenant,
            scope=RecordScope.CAMPUS,
            scope_ref=elsewhere.pk,
        )
        evict_rbac_caches([role_off_campus.pk])
        key_without_role = self.make_user(APPROVE, CREATE)
        request = self.submitted()

        for user in (role_off_campus, key_without_role):
            with self.subTest(user=user.pk):
                response = self.act(user, request, "approve")

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.reload(request.pk).status, LeaveStatus.PENDING)
        approved = self.act(with_both, request, "approve")
        self.assertEqual(approved.status_code, status.HTTP_200_OK, approved.json())

    def test_single_principal_as_subject_skips_to_next_step(self) -> None:
        principal = self.make_user()
        role = grant(principal, APPROVE, CREATE)
        self.make_staff(principal)
        self.set_chain({"kind": "role", "role_id": str(role.pk)}, ANY)

        request = self.submitted(principal)

        self.assertEqual(
            self.steps(request),
            [(1, "role", ApprovalDecision.SKIPPED), (2, "any", ApprovalDecision.PENDING)],
        )
        refused = self.act(principal, request, "approve")
        self.assertEqual(refused.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.act(self.approver, request, "approve").status_code, 200)

    def test_subject_cannot_approve_own_request_filed_on_behalf(self) -> None:
        principal = self.make_user(APPROVE, CREATE)
        principal_staff = self.make_staff(principal)

        request = self.submitted(self.hr, staff_id=str(principal_staff.pk))
        response = self.act(principal, request, "approve")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(response), {"approver_id"})
        request = self.reload(request.pk)
        self.assertEqual(request.status, LeaveStatus.PENDING)
        self.assertEqual(self.steps(request), [(1, "any", ApprovalDecision.PENDING)])
        admin = self.act(
            self.hr, request, "decide-as-admin", {"approve": True, "note": "On behalf."}
        )
        self.assertEqual(admin.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_policy_chain_edit_does_not_change_pending_request(self) -> None:
        request = self.submitted()
        self.set_chain(REPORTS_TO, ANY, ANY)

        self.assertEqual(self.steps(request), [(1, "any", ApprovalDecision.PENDING)])
        self.assertEqual(self.act(self.approver, request, "approve").status_code, 200)
        self.assertEqual(self.reload(request.pk).status, LeaveStatus.APPROVED)

    def test_department_transfer_with_pending_request(self) -> None:
        with tenant_context(self.tenant.id):
            first = DepartmentFactory(tenant=self.tenant)
            second = DepartmentFactory(tenant=self.tenant)
            self.policy.applicability = {"department_ids": [str(first.pk)]}
            self.policy.save(update_fields=["applicability", "updated_at"])
            LeavePolicyFactory(
                tenant=self.tenant,
                leave_type=self.leave_type,
                annual_quota_days=Decimal("20.0"),
                applicability={"department_ids": [str(second.pk)]},
            )
            self.staff.department = first
            self.staff.save(update_fields=["department", "updated_at"])
        request = self.submitted()
        with tenant_context(self.tenant.id):
            self.staff.department = second
            self.staff.save(update_fields=["department", "updated_at"])

        self.assertEqual(self.act(self.approver, request, "approve").status_code, 200)
        self.submitted(start=request.end_date + datetime.timedelta(days=7), days=1)

        with tenant_context(self.tenant.id):
            balances = list(LeaveBalance.objects.alive().filter(staff=self.staff))
        self.assertEqual(len(balances), 1)
        balance = balances[0]
        self.assertEqual(balance.pk, request.leave_balance_id)
        self.assertEqual(balance.entitled_days, Decimal("20.0"))
        counters = (balance.used_days, balance.pending_days)
        self.assertEqual(counters, (Decimal("3.0"), Decimal("1.0")))


class LateResolutionTests(StaffLeaveAPITestCase):
    """A request of a leave year already closed, decided late (decision 8, ruling 29).

    The old year is the one before today's. HR files the request in it (past dates need the
    on-behalf path), the year is closed with 2 days reserved, and the next year's carry is 10
    of the 12-day entitlement (the cap is 30, out of the way). Deciding the request late
    re-runs close for that balance in the same transaction.
    """

    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.policy.carry_forward_max_days = Decimal("30.0")
            self.policy.save(update_fields=["carry_forward_max_days", "updated_at"])
            self.old_year: LeaveYear = leave_year_for(self.year.start - datetime.timedelta(days=1))
        start = self.old_year.end - datetime.timedelta(days=10)
        self.request = self.submitted(self.hr, start=start, days=2, staff_id=str(self.staff.pk))
        self.old_balance = self.balance(year=self.old_year)

    def close(self) -> None:
        with tenant_context(self.tenant.id):
            close_year_for_balance(
                balance=LeaveBalance.objects.get(pk=self.old_balance.pk), actor_id=None
            )

    def carried(self) -> Decimal:
        return self.balance().carried_forward_days

    def test_reject_after_year_close_releases_reserve_and_carries_again(self) -> None:
        self.close()
        self.assertEqual(self.carried(), Decimal("10.0"))

        response = self.act(self.approver, self.request, "reject", {"note": "Needed."})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.balance(year=self.old_year).pending_days, Decimal(0))
        self.assertEqual(self.carried(), Decimal("12.0"))

    def test_revoke_after_year_close_carries_again(self) -> None:
        self.assertEqual(self.act(self.approver, self.request, "approve").status_code, 200)
        self.close()
        self.assertEqual(self.carried(), Decimal("10.0"))

        response = self.act(self.hr, self.request, "revoke", {"reason": "Not taken."})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.balance(year=self.old_year).used_days, Decimal(0))
        self.assertEqual(self.carried(), Decimal("12.0"))

    def test_close_failure_rolls_back_the_decision(self) -> None:
        """A real database error inside the close (L140), not a Python one: it aborts the
        transaction, and the decision is rolled back with it."""
        self.close()

        def division_by_zero(year):
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1/0")

        self.client.raise_request_exception = False
        with mock.patch(
            "apps.hr_leave.leave_balances.year_close.next_leave_year", side_effect=division_by_zero
        ):
            response = self.act(self.approver, self.request, "reject", {"note": "Needed."})

        self.assertEqual(response.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)
        request = self.reload(self.request.pk)
        self.assertEqual(request.status, LeaveStatus.PENDING)
        self.assertEqual(self.steps(request), [(1, "any", ApprovalDecision.PENDING)])
        self.assertEqual(self.balance(year=self.old_year).pending_days, Decimal("2.0"))
        self.assertEqual(self.carried(), Decimal("10.0"))

    def test_notice_failure_does_not_fail_the_late_decision(self) -> None:
        """The close is part of the decision (ruling 29); its notice is not. A real database
        error (L140), so only a savepoint keeps the decision's transaction usable."""
        self.close()

        def division_by_zero(*args, **kwargs):
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1/0")

        with mock.patch(
            "apps.hr_leave.leave_balances.year_close._announce", side_effect=division_by_zero
        ) as announce:
            response = self.act(self.approver, self.request, "reject", {"note": "Needed."})

        announce.assert_called_once()
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(self.request.pk).status, LeaveStatus.REJECTED)
        self.assertEqual(self.carried(), Decimal("12.0"))

    def test_decision_in_the_first_hour_of_the_new_year_closes_again(self) -> None:
        """01:00 on the new year's first day in Karachi is still the old year's last in UTC."""
        self.close()
        first_hour = datetime.datetime.combine(self.year.start, datetime.time(1), KARACHI)

        with self.school_clock(first_hour):
            response = self.act(self.approver, self.request, "reject", {"note": "Needed."})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.carried(), Decimal("12.0"))

    def test_decision_in_an_open_year_does_not_close(self) -> None:
        current = self.submitted()
        with mock.patch("apps.hr_leave.leave_requests.services.close_year_for_balance") as close:
            self.assertEqual(self.act(self.approver, current, "approve").status_code, 200)

        close.assert_not_called()
