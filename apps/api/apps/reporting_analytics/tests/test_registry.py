"""The module's permission keys and flag (reporting-analytics.md §4)."""

from __future__ import annotations

from django.test import SimpleTestCase

from core.rbac.registry import registry as permission_registry
from core.tenancy.features import registry as feature_registry

STAFF = {
    "school_owner",
    "school_admin",
    "principal",
    "vice_principal",
    "teacher",
    "class_teacher",
    "accountant",
    "finance_staff",
    "hr_staff",
    "reception",
    "admission_staff",
    "exam_staff",
    "librarian",
    "transport_manager",
    "transport_staff",
    "store_keeper",
    "it_admin",
}
EXPORTERS = {"school_owner", "school_admin", "principal", "accountant", "hr_staff"}
SCHEDULERS = {"school_owner", "school_admin", "principal", "accountant"}
CRUD = ("view", "create", "update", "delete")
LEADERS = {"school_owner", "school_admin", "principal", "vice_principal"}


def _roles() -> dict[str, set[str]]:
    return {spec.key: set(spec.default_roles) for spec in permission_registry.for_module("reports")}


class ReportingRegistryTests(SimpleTestCase):
    def test_only_the_keys_with_a_reader_are_registered(self) -> None:
        self.assertEqual(
            _roles(),
            {
                "reports.report.run": STAFF,
                "reports.report.export": EXPORTERS,
                **{f"reports.saved-report.{action}": STAFF for action in CRUD},
                **{f"reports.report-schedule.{action}": SCHEDULERS for action in CRUD},
                "reports.report-schedule.oversee": {"school_owner", "school_admin"},
                "reports.dashboard.view": STAFF,
                "reports.nl-query.query": STAFF,
                "reports.parent-engagement.view": LEADERS,
                "reports.parent-engagement.export": LEADERS,
            },
        )

    def test_the_module_and_its_ai_are_off_by_default(self) -> None:
        for key in ("module.reports", "ai.report_question"):
            with self.subTest(key):
                (spec,) = [item for item in feature_registry.all() if item.key == key]
                self.assertFalse(spec.default_enabled)
