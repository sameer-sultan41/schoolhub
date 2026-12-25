"""Two role changes at once, each on its own connection (L30, L203).

The first stays uncommitted here while the second runs in a thread. `pg_blocking_pids` shows the
second waiting for this one; each test is then decided by the outcome, not by the wait.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from typing import Any

from django.db import connection, connections
from django.test import override_settings
from rest_framework.test import APITransactionTestCase

from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
    grant_default_role,
)
from apps.staff_management.models import Staff
from apps.staff_management.services import lock_staff_row
from apps.staff_management.tests.factories import StaffFactory, enable_feature
from core.rbac.models import RecordScope, User, UserRole
from core.rbac.role_assignments import LastSchoolOwner, assign_role, remove_role
from core.rbac.roles import SCHOOL_OWNER
from core.rbac.tests.link_helpers import LINK_SETTINGS
from core.tenancy.context import tenant_atomic

LOCK_WAIT_SECONDS = 10
LOCK_POLL_SECONDS = 0.05


class TwoAtOnceTestCase(APITransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()

    def while_uncommitted(self, first: Callable[[], object], second: Callable[[], Any]) -> Any:
        """What ``second`` returned, having had to wait for ``first``'s transaction."""
        second_pid: Future[int] = Future()

        def contender() -> Any:
            try:
                with connection.cursor() as cursor:
                    cursor.execute("SELECT pg_backend_pid()")
                    second_pid.set_result(cursor.fetchone()[0])
                return second()
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                first()
                contending = pool.submit(contender)
                self.wait_until_blocked(second_pid.result(timeout=LOCK_WAIT_SECONDS), contending)
            return contending.result(timeout=LOCK_WAIT_SECONDS)

    def wait_until_blocked(self, pid: int, contending: Future) -> None:
        """Until backend ``pid`` waits for this connection; other workers' waits do not count."""
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while time.monotonic() < deadline:
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_backend_pid() = ANY(pg_blocking_pids(%s))", [pid])
                (blocked,) = cursor.fetchone()
            if blocked:
                return
            self.assertFalse(contending.done(), "the second change returned without waiting")
            time.sleep(LOCK_POLL_SECONDS)
        self.fail("the second change never waited for the first one")


class ConcurrentOwnerRemovalTests(TwoAtOnceTestCase):
    """Two owners taking the role from each other: different staff rows, so only the lock on
    the owner assignments makes them take turns."""

    def test_two_owners_removing_each_other_leave_one(self) -> None:
        with tenant_atomic(self.tenant.id):
            owners = [UserFactory(tenant=self.tenant) for _ in range(2)]
            for owner in owners:
                role = grant_default_role(owner, SCHOOL_OWNER)
                grant(owner)  # so neither is losing their last role
        kept, removed = [UserRole.objects.get(user=owner, role=role) for owner in owners]

        def second() -> None:
            with tenant_atomic(self.tenant.id):
                remove_role(UserRole.objects.get(pk=kept.pk), actor=owners[1])

        with self.assertRaises(LastSchoolOwner):
            self.while_uncommitted(lambda: remove_role(removed, actor=owners[0]), second)

        left = UserRole.objects.filter(user__in=owners, role=role)
        self.assertEqual([row.pk for row in left], [kept.pk])


@override_settings(**LINK_SETTINGS)
class StaffRowLockTests(TwoAtOnceTestCase):
    """The staff row's lock: the database accepts a repeated grant, as its scope_ref is NULL."""

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.staff")
            self.home, self.elsewhere = CampusFactory.create_batch(2, tenant=self.tenant)
            self.manager = UserFactory(tenant=self.tenant)
            self.member = UserFactory(tenant=self.tenant)
            self.staff = StaffFactory(tenant=self.tenant, campus=self.home, user_id=self.member.pk)
            self.role = grant(UserFactory(tenant=self.tenant), "staff.staff.view")
        authenticate(self.client, self.manager)

    def allow(self, **scope) -> None:
        grant(self.manager, "staff.staff.update", "staff.staff.view", **scope)

    def give(self):
        body = {"role_id": str(self.role.pk), "scope": RecordScope.ALL}
        return self.client.post(f"/api/v1/staff/{self.staff.pk}/roles", body, format="json")

    def move_away(self) -> None:
        lock_staff_row(self.staff.pk)
        Staff.objects.filter(pk=self.staff.pk).update(campus=self.elsewhere)

    def test_the_same_role_given_twice_at_once_is_given_once(self) -> None:
        self.allow()

        def first() -> None:
            lock_staff_row(self.staff.pk)
            assign_role(
                user=self.member,
                role_id=self.role.pk,
                scope=RecordScope.ALL,
                campus_id=None,
                actor=self.manager,
            )

        response = self.while_uncommitted(first, self.give)

        self.assertEqual(response.status_code, 409, response.json())
        self.assertEqual(response.json()["error"]["code"], "role_already_assigned")
        self.assertEqual(UserRole.objects.filter(user=self.member).count(), 1)

    def test_a_staff_member_moved_out_of_reach_meanwhile_is_404(self) -> None:
        self.allow(scope=RecordScope.CAMPUS, scope_ref=self.home.pk)

        response = self.while_uncommitted(self.move_away, self.give)

        self.assertEqual(response.status_code, 404, response.json())
        self.assertFalse(UserRole.objects.filter(user=self.member).exists())

    def test_an_invite_to_someone_moved_out_of_reach_meanwhile_is_404(self) -> None:
        self.allow(scope=RecordScope.CAMPUS, scope_ref=self.home.pk)
        with tenant_atomic(self.tenant.id):
            Staff.objects.filter(pk=self.staff.pk).update(user_id=None, email="new@example.test")

        response = self.while_uncommitted(
            self.move_away,
            lambda: self.client.post(f"/api/v1/staff/{self.staff.pk}:invite", {}, format="json"),
        )

        self.assertEqual(response.status_code, 404, response.json())
        self.assertFalse(User.objects.filter(email="new@example.test").exists())
