"""The admissions race tests' wait: until the contender's own backend waits on a lock (L30).

`pg_locks` is cluster-wide, so an unscoped `NOT granted` count can match another test
database's waiter (parallel CI workers share one server). The contender reports its
backend pid first, through `ContenderPid`, and only that pid's locks not yet granted count.
"""

from __future__ import annotations

import threading
import time
from concurrent.futures import Future
from unittest import TestCase

from django.db import connection

LOCK_WAIT_SECONDS = 10
LOCK_POLL_SECONDS = 0.05


class ContenderPid:
    """The contending thread's backend pid, set once from that thread."""

    def __init__(self) -> None:
        self._pid: int | None = None
        self._set = threading.Event()

    def record(self) -> None:
        """Call first in the contending thread, so its own connection is the one read."""
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_backend_pid()")
            (self._pid,) = cursor.fetchone()
        self._set.set()

    @property
    def pid(self) -> int | None:
        return self._pid if self._set.is_set() else None


def wait_until_blocked(
    test: TestCase, contending: Future, contender: ContenderPid, what: str
) -> None:
    """Return once ``contender`` waits on a lock; fail if it finishes first or never waits."""
    deadline = time.monotonic() + LOCK_WAIT_SECONDS
    while time.monotonic() < deadline:
        pid = contender.pid
        if pid is not None:
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT count(*) FROM pg_locks WHERE pid = %s AND NOT granted", [pid]
                )
                (waiting,) = cursor.fetchone()
            if waiting:
                return
        test.assertFalse(contending.done(), f"the {what} returned without waiting")
        time.sleep(LOCK_POLL_SECONDS)
    test.fail(f"the {what} never waited on a lock")
