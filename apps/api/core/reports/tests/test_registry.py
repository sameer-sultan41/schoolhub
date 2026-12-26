from __future__ import annotations

from decimal import Decimal

from django.test import SimpleTestCase

from core.reports.registry import registry
from core.reports.tests.support import fake_report, only_reports, undeclared_names
from core.reports.types import ChartSpec, Column, FilterSpec


class ReportRegistryTests(SimpleTestCase):
    def test_duplicate_key_refused(self) -> None:
        with only_reports(fake_report()), self.assertRaisesMessage(ValueError, "Duplicate report"):
            registry.register(fake_report(title="Another"))

    def test_a_declaration_that_cannot_work_is_refused(self) -> None:
        cases = {
            "a key without a dot": {"key": "library"},
            "a key with capitals": {"key": "Library.fake"},
            "no columns": {"columns": ()},
            "a column twice": {"columns": (Column("name", "text"), Column("name", "date"))},
            "a filter named like a period date": {"filters": (FilterSpec("as_of", "date"),)},
            "a reference without options": {"filters": (FilterSpec("campus", "reference"),)},
            "an enum without choices": {"filters": (FilterSpec("status", "enum"),)},
            "a minimum on a date": {"filters": (FilterSpec("since", "date", minimum=Decimal(0)),)},
            "a maximum on a date": {"filters": (FilterSpec("since", "date", maximum=Decimal(0)),)},
            "decimal places on a date": {
                "filters": (FilterSpec("since", "date", decimal_places=0),)
            },
            "a minimum above the maximum": {
                "filters": (FilterSpec("rate", "decimal", minimum=Decimal(2), maximum=Decimal(1)),)
            },
            "an unknown format": {"formats": ("docx",)},
            "a chart of a missing column": {"chart": ChartSpec("bar", "name", ("total",))},
            "comparison on a missing column": {"period": "range", "compare_on": "day"},
            "comparison on a user column": {
                "period": "range",
                "columns": (Column("cashier", "user"),),
                "compare_on": "cashier",
            },
            "comparison without a range": {"period": "as_of", "compare_on": "name"},
            "a refused future without a date": {"period": "range", "allows_future": False},
        }
        for case, overrides in cases.items():
            with self.subTest(case), only_reports(), self.assertRaises(ValueError):
                registry.register(fake_report(**overrides))

    def test_all_is_ordered_by_key(self) -> None:
        with only_reports(fake_report(key="library.b"), fake_report(key="library.a")):
            self.assertEqual([item.key for item in registry.all()], ["library.a", "library.b"])

    def test_every_definition_names_registered_permissions_and_features(self) -> None:
        for definition in registry.all():
            with self.subTest(definition.key):
                self.assertEqual(undeclared_names(definition), set())

    def test_the_names_check_catches_a_wrong_name(self) -> None:
        # The test above passes over an empty registry, so prove its check can fail.
        self.assertEqual(undeclared_names(fake_report()), set())
        bad = fake_report(
            view_key="library.nothing.view",
            export_key="library.nothing.export",
            also_keys=("library.other.view",),
            features=("module.nothing",),
            filters=(FilterSpec("thing", "reference", options="nothing"),),
        )
        self.assertEqual(
            undeclared_names(bad),
            {
                "library.nothing.view",
                "library.nothing.export",
                "library.other.view",
                "module.nothing",
                "nothing",
            },
        )
