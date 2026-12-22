"""Shared setup for the certificates_documents tests.

The module flag is on, because a test that failed on `module_disabled` would say nothing about
what it asserts. The acting user holds exactly the keys a test names, or every key the module
registers through `allow_everything`, so a denial can only come from what the test is about.
"""

from __future__ import annotations

from rest_framework.test import APIClient, APITestCase
from rest_framework_simplejwt.tokens import AccessToken

from apps.certificates_documents.tests.factories import (
    CampusFactory,
    StaffFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    grant,
)
from core.rbac.registry import registry
from core.tenancy.context import tenant_context


class CertificatesAPITestCase(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        authenticate(self.client, self.user)
        enable_feature(self.tenant, "module.certificates")

        with tenant_context(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)
            self.staff = StaffFactory(tenant=self.tenant, campus=self.campus)

    def allow(self, *keys: str, user=None) -> None:
        grant(user or self.user, *keys)

    def allow_everything(self, user=None) -> None:
        """Every key the module declares, plus the settings keys its settings route reads."""
        keys = [spec.key for spec in registry.for_module("certificates")]
        self.allow(*keys, "school.settings.view", "school.settings.update", user=user)

    def bearer_client(self, user=None) -> APIClient:
        """A client with `user`'s (default: `self.user`) access token and no session (L63)."""
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(user or self.user)}")
        return client

    def field_errors(self, response) -> set[str]:
        return {detail["field"] for detail in response.json()["error"]["details"]}
