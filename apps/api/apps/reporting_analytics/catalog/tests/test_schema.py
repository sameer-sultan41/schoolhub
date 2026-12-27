"""The generated enums of report and column keys, with and without registered reports."""

from __future__ import annotations

from django.test import SimpleTestCase
from drf_spectacular.drainage import GENERATOR_STATS
from drf_spectacular.generators import SchemaGenerator
from drf_spectacular.validation import validate_schema

from core.reports.tests.support import fake_report, only_reports
from core.reports.types import Column


class ReportKeySchemaTests(SimpleTestCase):
    def _schemas(self) -> dict:
        with GENERATOR_STATS.silence():
            schema = SchemaGenerator().get_schema(request=None, public=True)
        validate_schema(schema)
        return schema["components"]["schemas"]

    def test_enums_hold_every_registered_key_once(self) -> None:
        shared = Column("name", "text")
        with only_reports(
            fake_report(key="library.b", columns=(shared, Column("total", "money"))),
            fake_report(key="library.a", columns=(shared,)),
        ):
            schemas = self._schemas()

        self.assertEqual(schemas["ReportKeyEnum"]["enum"], ["library.a", "library.b"])
        self.assertEqual(schemas["ReportColumnKeyEnum"]["enum"], ["name", "total"])

    def test_no_reports_still_makes_a_valid_schema(self) -> None:
        with only_reports():
            schemas = self._schemas()

        self.assertEqual(schemas["ReportKeyEnum"], {"type": "string"})
        self.assertEqual(schemas["ReportColumnKeyEnum"], {"type": "string"})
