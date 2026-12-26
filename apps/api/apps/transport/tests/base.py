"""Shared setup for the transport tests: a school with transport and finance on."""

from __future__ import annotations

from rest_framework.test import APITestCase

from apps.transport.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    grant,
)


class TransportAPITestCase(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        authenticate(self.client, self.user)
        enable_feature(self.tenant, "module.transport")
        enable_feature(self.tenant, "module.fees_finance")

    def allow(self, *keys: str, user=None) -> None:
        grant(user or self.user, *keys)

    def field_errors(self, response) -> set[str]:
        return {detail["field"] for detail in response.json()["error"]["details"]}
