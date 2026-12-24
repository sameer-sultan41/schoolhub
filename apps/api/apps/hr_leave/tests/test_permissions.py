"""The permission keys hr_leave registers (§4, plus `summarize` and `manage`)."""

from django.test import SimpleTestCase

from core.rbac.registry import registry

REQUEST_VIEWERS = {"hr_staff", "school_admin", "principal", "vice_principal"}


class DefaultKeyTests(SimpleTestCase):
    def test_teacher_default_keys_exclude_view_and_manage(self) -> None:
        keys = registry.keys_for_role("teacher")

        self.assertNotIn("hr.leave-request.view", keys)
        self.assertNotIn("hr.leave-request.manage", keys)
        self.assertNotIn("hr.leave-balance.update", keys)
        self.assertIn("hr.leave-request.create", keys)
        self.assertIn("hr.leave-request.update", keys)
        self.assertIn("hr.leave-balance.view", keys)

    def test_request_view_defaults_to_the_management_roles_only(self) -> None:
        self.assertEqual(set(registry.get("hr.leave-request.view").default_roles), REQUEST_VIEWERS)

    def test_manage_goes_to_hr_staff_and_school_admin(self) -> None:
        self.assertEqual(
            set(registry.get("hr.leave-request.manage").default_roles),
            {"hr_staff", "school_admin"},
        )

    def test_settings_update_goes_to_hr_staff_and_school_admin(self) -> None:
        self.assertEqual(
            set(registry.get("hr.settings.update").default_roles), {"hr_staff", "school_admin"}
        )

    def test_summarize_has_the_roles_of_the_report_view(self) -> None:
        self.assertEqual(
            registry.get("hr.report.summarize").default_roles,
            registry.get("hr.report.view").default_roles,
        )

    def test_portal_roles_hold_no_hr_key(self) -> None:
        for role in ("student", "guardian"):
            self.assertEqual([k for k in registry.keys_for_role(role) if k.startswith("hr.")], [])

    def test_every_section_4_key_is_registered(self) -> None:
        expected = {
            "hr.leave-type.create",
            "hr.leave-type.update",
            "hr.leave-type.delete",
            "hr.leave-policy.create",
            "hr.leave-policy.update",
            "hr.leave-balance.view",
            "hr.leave-balance.update",
            "hr.leave-request.create",
            "hr.leave-request.view",
            "hr.leave-request.update",
            "hr.leave-request.approve",
            "hr.leave-request.manage",
            "hr.settings.update",
            "hr.staff-history.view",
            "hr.report.view",
            "hr.report.export",
            "hr.report.summarize",
        }

        self.assertEqual({spec.key for spec in registry.for_module("hr")}, expected)
