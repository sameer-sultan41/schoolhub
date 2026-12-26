"""Two calls at once, each on its own connection (L30), for `TransactionTestCase` classes."""

from __future__ import annotations

import uuid
from collections.abc import Callable

from django.db import connections

from core.tenancy.context import tenant_atomic


def call_in_thread(tenant_id: uuid.UUID, call: Callable):
    """``call``'s result in its own transaction; the thread's connection is closed afterwards."""
    try:
        with tenant_atomic(tenant_id):
            return call()
    finally:
        connections.close_all()
