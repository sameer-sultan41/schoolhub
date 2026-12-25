"""Shared setup for the library tests.

The acting user holds exactly the keys a test names, so a denial can only come from what the
test is about.
"""

from __future__ import annotations

from collections.abc import Callable
from unittest import mock

from rest_framework.response import Response
from rest_framework.test import APIClient, APITestCase

from apps.library.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    grant,
)
from core.files.storage import NullPresigner
from core.jobs.models import BackgroundJob
from core.jobs.tests.base import run_on_commit
from core.rbac.registry import registry
from core.rbac.roles import PORTAL_ROLES
from core.tenancy.context import tenant_context


class LibraryAPITestCase(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        authenticate(self.client, self.user)
        enable_feature(self.tenant, "module.library")

    def allow(self, *keys: str) -> None:
        grant(self.user, *keys)

    def allow_everything(self) -> None:
        self.allow(*(spec.key for spec in registry.for_module("library")))

    def client_as(self, role: str) -> APIClient:
        """A client for a new user with ``role``'s default keys; portal roles are restricted."""
        user = UserFactory(tenant=self.tenant)
        grant(
            user,
            *registry.keys_for_role(role),
            is_restricted_principal=role in PORTAL_ROLES,
        )
        client = APIClient()
        authenticate(client, user)
        return client

    def assert_ties_page_apart(self, url: str, viewset, rows) -> None:
        """`rows` tie on the default order's other keys, so only `id` can order them."""
        # Checked apart: StableOrderingFilter adds the key too, which hides a missing one.
        self.assertEqual(viewset.ordering[-1], "id")
        seen = []
        for page in range(1, len(rows) + 1):
            response = self.client.get(url, {"page_size": 1, "page": page})
            self.assertEqual(response.status_code, 200)
            seen.append(response.json()["data"][0]["id"])
        self.assertEqual(seen, sorted(str(row.pk) for row in rows))

    def field_errors(self, response) -> set[str]:
        return {detail["field"] for detail in response.json()["error"]["details"]}

    def finished_job(self, send: Callable[[], Response]) -> BackgroundJob:
        """The job `send` queued, once its task has run."""
        response = run_on_commit(self, send)
        self.assertEqual(response.status_code, 202, response.content)
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])

    def job_count(self) -> int:
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.count()

    def capture_storage(self) -> mock.Mock:
        """The storage client the jobs write files through; read the bytes from its `put`."""
        presigner = mock.Mock(spec=NullPresigner)
        patcher = mock.patch("core.files.services.get_presigner", return_value=presigner)
        patcher.start()
        self.addCleanup(patcher.stop)
        return presigner
