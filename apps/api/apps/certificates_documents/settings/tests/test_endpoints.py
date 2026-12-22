"""`/certificate-settings`: the keys, the merge, the chain rule and the defensive read."""

from __future__ import annotations

from rest_framework import status

from apps.certificates_documents.settings import services
from apps.certificates_documents.tests.base import CertificatesAPITestCase
from apps.certificates_documents.tests.factories import (
    configure_certificates,
    disable_feature,
)
from core.audit.models import AuditLog
from core.rbac.models import Role
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

SETTINGS = "/api/v1/certificate-settings"
VIEW = "school.settings.view"
UPDATE = "school.settings.update"
DEFAULTS = {"default_approval_chain": [{"kind": "any"}], "tc_requires_clear_dues": True}


class CertificateSettingsTests(CertificatesAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, UPDATE)

    def row(self) -> TenantSettings:
        with tenant_context(self.tenant.id):
            return TenantSettings.objects.get(tenant=self.tenant)

    def patch(self, body: dict):
        return self.client.patch(SETTINGS, body, format="json")

    def test_defaults_are_read_when_nothing_is_configured(self) -> None:
        response = self.client.get(SETTINGS)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"], DEFAULTS)

    def test_settings_patch_keeps_other_namespaces(self) -> None:
        with tenant_context(self.tenant.id):
            TenantSettings.objects.update_or_create(
                tenant=self.tenant,
                defaults={
                    "hr": {"escalation_days": 9},
                    "academic": {"working_days": [0, 1]},
                    "certificates": {"kept": "yes", "tc_requires_clear_dues": True},
                },
            )
        role = Role.objects.create(tenant=self.tenant, slug="registrar", name="Registrar")
        chain = [{"kind": "role", "role_id": str(role.pk)}, {"kind": "any"}]

        first = self.patch({"default_approval_chain": chain})
        second = self.patch({"tc_requires_clear_dues": False})

        self.assertEqual(first.status_code, status.HTTP_200_OK, first.json())
        self.assertEqual(second.status_code, status.HTTP_200_OK, second.json())
        self.assertEqual(
            second.json()["data"],
            {"default_approval_chain": chain, "tc_requires_clear_dues": False},
        )
        row = self.row()
        self.assertEqual(row.hr, {"escalation_days": 9})
        self.assertEqual(row.academic, {"working_days": [0, 1]})
        self.assertEqual(
            row.certificates,
            {"kept": "yes", "default_approval_chain": chain, "tc_requires_clear_dues": False},
        )

    def test_a_null_chain_returns_to_the_default(self) -> None:
        configure_certificates(
            self.tenant, default_approval_chain=[{"kind": "any"}, {"kind": "any"}]
        )

        response = self.patch({"default_approval_chain": None})

        self.assertEqual(response.json()["data"], DEFAULTS)
        self.assertNotIn("default_approval_chain", self.row().certificates)

    def test_default_chain_refuses_reports_to(self) -> None:
        response = self.patch({"default_approval_chain": [{"kind": "reports_to"}, {"kind": "any"}]})

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(self.field_errors(response), {"default_approval_chain"})

    def test_malformed_stored_settings_fall_back_to_defaults(self) -> None:
        malformed: list[object] = [
            {"default_approval_chain": "any", "tc_requires_clear_dues": "no"},
            {"default_approval_chain": [], "tc_requires_clear_dues": 0},
            {"default_approval_chain": [{"kind": "role"}], "tc_requires_clear_dues": None},
            # A default covers students, who have no manager, so a stored one is not honoured.
            {"default_approval_chain": [{"kind": "reports_to"}]},
            ["not", "an", "object"],
        ]
        for stored in malformed:
            with self.subTest(stored=stored), tenant_context(self.tenant.id):
                TenantSettings.objects.update_or_create(
                    tenant=self.tenant, defaults={"certificates": stored}
                )
                self.assertEqual(services.certificate_settings(), services.CertificateSettings())

    def test_a_change_is_audited_with_both_states(self) -> None:
        self.patch({"tc_requires_clear_dues": False})

        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(resource_id=self.row().pk, action="update")
        self.assertEqual(entry.before, DEFAULTS)
        self.assertEqual(entry.after, {**DEFAULTS, "tc_requires_clear_dues": False})


class CertificateSettingsAccessTests(CertificatesAPITestCase):
    def test_the_view_key_reads_but_does_not_write(self) -> None:
        self.assertEqual(self.client.get(SETTINGS).status_code, status.HTTP_403_FORBIDDEN)

        self.allow(VIEW)

        self.assertEqual(self.client.get(SETTINGS).status_code, status.HTTP_200_OK)
        response = self.client.patch(SETTINGS, {"tc_requires_clear_dues": False}, format="json")
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_a_bearer_token_without_a_session_reads_the_settings(self) -> None:
        self.allow(VIEW)

        response = self.bearer_client().get(SETTINGS)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"], DEFAULTS)

    def test_a_disabled_module_refuses_both_methods(self) -> None:
        self.allow_everything()
        disable_feature(self.tenant, "module.certificates")

        for response in (
            self.client.get(SETTINGS),
            self.client.patch(SETTINGS, {"tc_requires_clear_dues": False}, format="json"),
        ):
            self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
            self.assertEqual(response.json()["error"]["code"], "module_disabled")
