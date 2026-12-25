"""Two calls at once, each on its own connection (L30), for `TransactionTestCase` classes."""

from __future__ import annotations

import time
import uuid
from collections.abc import Callable
from concurrent.futures import Future

from django.db import connection, connections

from core.tenancy.context import tenant_atomic

LOCK_WAIT_SECONDS = 10
LOCK_POLL_SECONDS = 0.05


def call_in_thread(tenant_id: uuid.UUID, call: Callable):
    """``call``'s result in its own transaction; the thread's connection is closed afterwards."""
    try:
        with tenant_atomic(tenant_id):
            return call()
    finally:
        connections.close_all()


class BlockingMixin:
    def wait_until_blocked(self, contending: Future) -> None:
        """Poll `pg_locks` until some backend waits on a lock, i.e. the contender is blocked."""
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while time.monotonic() < deadline:
            with connection.cursor() as cursor:
                cursor.execute("SELECT count(*) FROM pg_locks WHERE NOT granted")
                (waiting,) = cursor.fetchone()
            if waiting:
                return
            self.assertFalse(contending.done(), "the contending call returned without waiting")
            time.sleep(LOCK_POLL_SECONDS)
        self.fail("the contending call never waited on a lock")
