"""Shared setup for the library tests.

The acting user holds exactly the keys a test names, so a denial can only come from what the
test is about.
"""

from __future__ import annotations

from rest_framework.test import APIClient, APITestCase

from apps.library.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    grant,
)
from core.rbac.registry import registry
from core.rbac.roles import PORTAL_ROLES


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
