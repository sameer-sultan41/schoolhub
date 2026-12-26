"""The module's code-declared registries: permission keys, feature flag, upload purpose."""

from __future__ import annotations

from datetime import timedelta

from django.test import SimpleTestCase

from apps.admissions import constants
from apps.admissions.uploads import APPLICATION_DOCUMENT
from core.files.purposes import registry as upload_registry
from core.rbac.registry import registry as permission_registry
from core.tenancy.features import registry as feature_registry

# docs/03-modules/admissions.md §4, with the "a / b / c" shorthand expanded, plus
# `admissions.application.enroll` (D11) and the read keys `admissions.campaign.view`,
# `admissions.interview.view` and `admissions.decision.view`.
SECTION_4_KEYS = {
    "admissions.campaign.view",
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
    "admissions.interview.view",
    "admissions.interview.create",
    "admissions.interview.update",
    "admissions.decision.view",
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

    def test_every_role_that_works_on_or_decides_an_application_can_read_it(self) -> None:
        expected = (
            _roles("admissions.application.create")
            | _roles("admissions.application.update")
            | _roles("admissions.application.enroll")
            | _roles("admissions.decision.approve")
        )
        self.assertEqual(_roles("admissions.application.view"), expected)
        self.assertEqual(
            _roles("admissions.application.view"), {"admission_staff", "school_admin", "principal"}
        )

    def test_every_campaign_or_report_role_can_read_campaigns(self) -> None:
        expected = (
            _roles("admissions.campaign.create")
            | _roles("admissions.campaign.update")
            | _roles("admissions.campaign.publish")
            | _roles("admissions.report.view")
        )
        self.assertEqual(_roles("admissions.campaign.view"), expected)

    def test_every_role_that_starts_an_application_can_read_campaigns(self) -> None:
        # Both resolve the campaign under the caller's campaign scope; without the read key
        # the role would get a 404 for every campaign (ADR-0031).
        readers = _roles("admissions.campaign.view")
        for key in ("admissions.application.create", "admissions.lead.convert"):
            with self.subTest(key=key):
                self.assertTrue(_roles(key))
                self.assertLessEqual(_roles(key), readers)

    def test_every_converting_role_can_create_applications(self) -> None:
        # `:convert` checks the application's campus under `admissions.application.create`.
        self.assertTrue(_roles("admissions.lead.convert"))
        self.assertLessEqual(
            _roles("admissions.lead.convert"), _roles("admissions.application.create")
        )

    def test_every_interview_or_report_role_can_read_interviews(self) -> None:
        expected = (
            _roles("admissions.interview.create")
            | _roles("admissions.interview.update")
            | _roles("admissions.report.view")
        )
        self.assertEqual(_roles("admissions.interview.view"), expected)
        self.assertEqual(
            _roles("admissions.interview.view"),
            {"admission_staff", "school_admin", "school_owner", "principal"},
        )

    def test_every_decision_or_report_role_can_read_decisions(self) -> None:
        expected = (
            _roles("admissions.decision.create")
            | _roles("admissions.decision.approve")
            | _roles("admissions.report.view")
        )
        self.assertEqual(_roles("admissions.decision.view"), expected)
        self.assertEqual(
            _roles("admissions.decision.view"),
            {"admission_staff", "school_admin", "school_owner", "principal"},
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
        self.assertLess(constants.FORM_SCHEMA_MAX_BYTES, constants.PUBLIC_BODY_MAX_BYTES)

    def test_the_limits_are_the_planned_values(self) -> None:
        """D5, D6, D9 and D12 fix these; the dashboard and renderer zod schemas mirror them."""
        self.assertEqual(
            {
                "FORM_SCHEMA_MAX_FIELDS": constants.FORM_SCHEMA_MAX_FIELDS,
                "FORM_SCHEMA_MAX_BYTES": constants.FORM_SCHEMA_MAX_BYTES,
                "FORM_DATA_MAX_BYTES": constants.FORM_DATA_MAX_BYTES,
                "TEXT_ANSWER_MAX": constants.TEXT_ANSWER_MAX,
                "TEXTAREA_ANSWER_MAX": constants.TEXTAREA_ANSWER_MAX,
                "PUBLIC_BODY_MAX_BYTES": constants.PUBLIC_BODY_MAX_BYTES,
                "OFFER_REMINDER_DAYS": constants.OFFER_REMINDER_DAYS,
                "TRACKING_LINK_TTL": constants.TRACKING_LINK_TTL,
                "MAX_UPLOADS_PER_TYPE": constants.MAX_UPLOADS_PER_TYPE,
                "MAX_UPLOADS_PER_APPLICATION": constants.MAX_UPLOADS_PER_APPLICATION,
            },
            {
                "FORM_SCHEMA_MAX_FIELDS": 30,
                "FORM_SCHEMA_MAX_BYTES": 4096,
                "FORM_DATA_MAX_BYTES": 5120,
                "TEXT_ANSWER_MAX": 150,
                "TEXTAREA_ANSWER_MAX": 500,
                "PUBLIC_BODY_MAX_BYTES": 8192,
                "OFFER_REMINDER_DAYS": (3, 1),
                "TRACKING_LINK_TTL": timedelta(minutes=15),
                "MAX_UPLOADS_PER_TYPE": 3,
                "MAX_UPLOADS_PER_APPLICATION": 20,
            },
        )
