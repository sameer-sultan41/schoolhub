"""The permission keys and the feature flag transport registers (§4)."""

from django.test import SimpleTestCase

from core.rbac.registry import registry
from core.tenancy.features import registry as features

EXPECTED_ROLES = {
    "transport.settings.view": {"transport_manager", "school_admin"},
    "transport.settings.update": {"transport_manager", "school_admin"},
    "transport.vehicle.view": {"transport_manager", "school_admin"},
    "transport.vehicle.create": {"transport_manager"},
    "transport.vehicle.update": {"transport_manager"},
    "transport.vehicle.delete": {"transport_manager"},
    "transport.driver.view": {"transport_manager", "hr_staff"},
    "transport.driver.create": {"transport_manager"},
    "transport.driver.update": {"transport_manager"},
    "transport.route.view": {
        "transport_manager",
        "transport_staff",
        "school_admin",
        "school_owner",
    },
    "transport.route.create": {"transport_manager"},
    "transport.route.update": {"transport_manager"},
    "transport.route.delete": {"transport_manager"},
    "transport.trip-alert.create": {"transport_manager", "transport_staff"},
    "transport.assignment.view": {
        "transport_manager",
        "transport_staff",
        "school_admin",
        "school_owner",
        "guardian",
        "student",
    },
    "transport.assignment.assign": {"transport_manager"},
    "transport.assignment.approve": {"school_admin", "school_owner"},
    "transport.maintenance.view": {"transport_manager"},
    "transport.maintenance.create": {"transport_manager"},
    "transport.maintenance.update": {"transport_manager"},
    "transport.report.view": {"transport_manager", "school_admin", "school_owner", "accountant"},
    "transport.report.export": {"transport_manager", "school_admin", "school_owner"},
}


class RegistryTests(SimpleTestCase):
    def test_every_key_has_the_default_roles_of_section_4(self) -> None:
        registered = {
            spec.key: set(spec.default_roles) for spec in registry.for_module("transport")
        }

        self.assertEqual(registered, EXPECTED_ROLES)

    def test_the_module_is_off_until_a_school_turns_it_on(self) -> None:
        defaults = {spec.key: spec.default_enabled for spec in features.all()}

        self.assertIs(defaults["module.transport"], False)
