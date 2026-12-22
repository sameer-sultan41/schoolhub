"""Two requests at once, each on its own connection (L30).

As in `website_cms/pages/tests/test_concurrency.py`: one change stays uncommitted on this
connection while a second thread sends a request on its own.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor

from django.db import connection, connections
from rest_framework.test import APITransactionTestCase
from rest_framework_simplejwt.tokens import AccessToken

from apps.inventory_assets.tests.factories import (
    TenantFactory,
    UserFactory,
    enable_feature,
    grant,
)
from core.tenancy.context import tenant_atomic

LOCK_WAIT_SECONDS = 10
LOCK_POLL_SECONDS = 0.05


class InventoryConcurrencyTestCase(APITransactionTestCase):
    keys: tuple[str, ...] = ()

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.inventory")
            user = UserFactory(tenant=self.tenant)
            grant(user, *self.keys)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(user)}")

    def in_thread(self, call: Callable):
        """``call``'s result; the thread's own connection is closed afterwards."""
        try:
            return call()
        finally:
            connections.close_all()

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

    def patch_during(self, change: Callable[[], None], url: str, body: dict):
        """The response to a PATCH that has to wait while ``change`` is uncommitted."""
        return self._request_during(change, lambda: self.client.patch(url, body, format="json"))

    def post_during(self, change: Callable[[], None], url: str, body: dict):
        """The response to a POST that has to wait while ``change`` is uncommitted."""
        return self._request_during(change, lambda: self.client.post(url, body, format="json"))

    def _request_during(self, change: Callable[[], None], send: Callable):
        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                change()
                contending = pool.submit(self.in_thread, send)
                self.wait_until_blocked(contending)
            return contending.result(timeout=LOCK_WAIT_SECONDS)
