"""Cross-tenant isolation on every certificates_documents route (ADR-0004).

`/certificate-settings` has no path id: it is one row per school, resolved from the caller's
tenant, so the leak to rule out is reading or writing the *other* school's row, or naming the
other school's role in one's own chain. Every route added later gets its entry here.
"""

from __future__ import annotations

from rest_framework import status

from apps.certificates_documents.tests.base import CertificatesAPITestCase
from apps.certificates_documents.tests.factories import (
    TenantFactory,
    configure_certificates,
    enable_feature,
)
from core.rbac.models import Role
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

SETTINGS = "/api/v1/certificate-settings"


class CertificateSettingsCrossTenantTests(CertificatesAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.certificates")
        self.other_role = Role.objects.create(tenant=self.other, slug="other-role", name="Other")
        configure_certificates(
            self.other,
            default_approval_chain=[{"kind": "role", "role_id": str(self.other_role.pk)}],
            tc_requires_clear_dues=False,
        )

    def other_certificates(self) -> dict:
        with tenant_context(self.other.id):
            return dict(TenantSettings.objects.get(tenant=self.other).certificates)

    def test_read_returns_the_callers_own_settings(self) -> None:
        data = self.client.get(SETTINGS).json()["data"]

        self.assertEqual(
            data, {"default_approval_chain": [{"kind": "any"}], "tc_requires_clear_dues": True}
        )

    def test_write_leaves_the_other_schools_row_alone(self) -> None:
        before = self.other_certificates()

        response = self.client.patch(
            SETTINGS, {"default_approval_chain": [{"kind": "any"}]}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.other_certificates(), before)

    def test_another_schools_role_is_refused_as_if_it_did_not_exist(self) -> None:
        response = self.client.patch(
            SETTINGS,
            {"default_approval_chain": [{"kind": "role", "role_id": str(self.other_role.pk)}]},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(response.json()["error"]["code"], "validation_error")
        self.assertIn("this role does not exist", str(response.json()["error"]["details"]))
