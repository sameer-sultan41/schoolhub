"""Two owners taking the role from each other at once (L30).

Each works on the other's staff row, so the row lock alone lets both through. The second must
wait on the locked owner assignments, then see that only one owner is left.
"""

from __future__ import annotations

import time
from concurrent.futures import Future, ThreadPoolExecutor

from django.db import connection, connections
from django.test import TransactionTestCase

from apps.school_organization.tests.factories import (
    TenantFactory,
    UserFactory,
    grant,
    grant_default_role,
)
from core.rbac.models import UserRole
from core.rbac.role_assignments import LastSchoolOwner, remove_role
from core.rbac.roles import SCHOOL_OWNER
from core.tenancy.context import tenant_atomic

LOCK_WAIT_SECONDS = 10
LOCK_POLL_SECONDS = 0.05


class ConcurrentOwnerRemovalTests(TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        tenant = TenantFactory()
        self.tenant_id = tenant.id
        with tenant_atomic(tenant.id):
            self.owners = [UserFactory(tenant=tenant) for _ in range(2)]
            for owner in self.owners:
                role = grant_default_role(owner, SCHOOL_OWNER)
                grant(owner)  # so neither is losing their last role
        self.assignments = list(UserRole.objects.filter(role=role).order_by("created_at"))

    def wait_until_blocked(self, contending: Future) -> None:
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while time.monotonic() < deadline:
            with connection.cursor() as cursor:
                cursor.execute("SELECT count(*) FROM pg_locks WHERE NOT granted")
                (waiting,) = cursor.fetchone()
            if waiting:
                return
            self.assertFalse(contending.done(), "the second removal returned without waiting")
            time.sleep(LOCK_POLL_SECONDS)
        self.fail("the second removal never waited on a lock")

    def test_two_owners_removing_each_other_leave_one(self) -> None:
        def contender() -> None:
            try:
                with tenant_atomic(self.tenant_id):
                    row = UserRole.objects.get(pk=self.assignments[0].pk)
                    remove_role(row, actor=self.owners[1])
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant_id):
                remove_role(self.assignments[1], actor=self.owners[0])
                contending = pool.submit(contender)
                self.wait_until_blocked(contending)
            with self.assertRaises(LastSchoolOwner):
                contending.result(timeout=LOCK_WAIT_SECONDS)

        left = UserRole.objects.filter(pk__in=[row.pk for row in self.assignments])
        self.assertEqual([row.pk for row in left], [self.assignments[0].pk])
