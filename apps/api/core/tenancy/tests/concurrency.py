"""Run two transactions against each other and prove the second one waited on a lock."""

from __future__ import annotations

import time
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor

from django.db import connection, connections
from rest_framework.exceptions import APIException

from core.tenancy.context import tenant_atomic

LOCK_WAIT_SECONDS = 10
LOCK_POLL_SECONDS = 0.05

# `pg_locks.database` is null for a wait on another transaction, so the backend's own is used.
WAITING_LOCKS = """
    SELECT count(*)
    FROM pg_locks
    JOIN pg_stat_activity ON pg_stat_activity.pid = pg_locks.pid
    WHERE NOT pg_locks.granted AND pg_stat_activity.datname = current_database()
"""


class LockWaitMixin:
    """Wait for a lock in this test's own database: `pg_locks` covers the whole server (L272)."""

    def wait_until_blocked(self, contending: Future) -> None:
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while time.monotonic() < deadline:
            with connection.cursor() as cursor:
                # `pg_stat_activity` is otherwise fixed at this transaction's first read of it.
                cursor.execute("SELECT pg_stat_clear_snapshot()")
                cursor.execute(WAITING_LOCKS)
                (waiting,) = cursor.fetchone()
            if waiting:
                return
            self.assertFalse(contending.done(), "the second transaction never waited")
            time.sleep(LOCK_POLL_SECONDS)
        self.fail("the second transaction never waited on a lock")


class RaceMixin(LockWaitMixin):
    """For a `TransactionTestCase` whose `setUp` sets `self.tenant`."""

    def race(self, first: Callable[[], object], second: Callable[[], object]) -> object:
        """Run `second` while `first` is uncommitted; return its result, or the refusal it got."""

        def contender() -> object:
            try:
                with tenant_atomic(self.tenant.id):
                    return second()
            except APIException as refusal:
                return refusal
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                first()
                contending = pool.submit(contender)
                self.wait_until_blocked(contending)
            return contending.result(timeout=LOCK_WAIT_SECONDS)
