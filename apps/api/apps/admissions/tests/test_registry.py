"""The module's code-declared registries: permission keys, feature flag, upload purpose."""

from __future__ import annotations

from django.test import SimpleTestCase

from apps.admissions import constants
from apps.admissions.uploads import APPLICATION_DOCUMENT
from core.files.purposes import registry as upload_registry
from core.rbac.registry import registry as permission_registry
from core.tenancy.features import registry as feature_registry

# docs/03-modules/admissions.md §4, with the "a / b / c" shorthand expanded, plus
# `admissions.application.enroll` (D11).
SECTION_4_KEYS = {
    "admissions.campaign.create",
    "admissions.campaign.update",
    "admissions.campaign.publish",
    "admissions.enquiry.create",
    "admissions.enquiry.view",
    "admissions.enquiry.update",
    "admissions.lead.create",
    "admissions.lead.view",
    "admissions.lead.update",
    "admissions.lead.convert",
    "admissions.application.create",
    "admissions.application.view",
    "admissions.application.update",
    "admissions.application.enroll",
    "admissions.application-document.verify",
    "admissions.interview.create",
    "admissions.interview.update",
    "admissions.decision.create",
    "admissions.decision.approve",
    "admissions.report.view",
    "admissions.report.export",
}


def _roles(key: str) -> set[str]:
    return set(next(s for s in permission_registry.all() if s.key == key).default_roles)


class PermissionKeyTests(SimpleTestCase):
    def test_all_section4_keys_registered(self) -> None:
        registered = {spec.key for spec in permission_registry.for_module("admissions")}
        self.assertEqual(registered, SECTION_4_KEYS)

    def test_enroll_defaults_to_school_admin_and_admission_staff(self) -> None:
        self.assertEqual(
            _roles("admissions.application.enroll"), {"school_admin", "admission_staff"}
        )

    def test_reception_can_create_and_view_leads_but_not_update_them(self) -> None:
        self.assertIn("reception", _roles("admissions.lead.create"))
        self.assertIn("reception", _roles("admissions.lead.view"))
        self.assertNotIn("reception", _roles("admissions.lead.update"))

    def test_the_drafting_role_does_not_approve_by_default(self) -> None:
        self.assertEqual(_roles("admissions.decision.approve"), {"principal", "school_admin"})
        self.assertEqual(_roles("admissions.decision.create"), {"admission_staff"})


class FeatureAndUploadTests(SimpleTestCase):
    def test_the_module_flag_ships_off(self) -> None:
        spec = next(s for s in feature_registry.all() if s.key == "module.admissions")
        self.assertIs(spec.default_enabled, False)

    def test_application_document_purpose(self) -> None:
        spec = upload_registry.get("admissions.application-document")
        assert spec is not None
        self.assertIs(spec, APPLICATION_DOCUMENT)
        self.assertEqual(spec.mime_types, {"image/jpeg", "image/png", "application/pdf"})
        self.assertEqual(spec.max_size_bytes, 10 * 1024 * 1024)
        self.assertTrue(spec.module_gated)
        self.assertTrue(spec.public_uploadable)
        self.assertFalse(spec.portal_uploadable)


class ConstantsTests(SimpleTestCase):
    def test_the_form_budget_fits_the_public_body_cap(self) -> None:
        """D12: a full form's schema and answers stay under the 8 KB WAF body limit."""
        self.assertLess(constants.FORM_DATA_MAX_BYTES, constants.PUBLIC_BODY_MAX_BYTES)
        self.assertEqual(constants.PUBLIC_BODY_MAX_BYTES, 8192)
        self.assertEqual(constants.FORM_SCHEMA_MAX_FIELDS, 30)
