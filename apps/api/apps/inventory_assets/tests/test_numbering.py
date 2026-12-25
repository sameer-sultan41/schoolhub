"""Pattern checks and allocation for asset tags and purchase-order numbers."""

from __future__ import annotations

import datetime

from django.test import SimpleTestCase, TestCase

from apps.inventory_assets.numbering import allocate_from_pattern, pattern_error
from apps.inventory_assets.tests.factories import TenantFactory
from core.tenancy.context import tenant_context

IN_2026 = datetime.date(2026, 12, 31)
IN_2027 = datetime.date(2027, 1, 1)


class PatternErrorTests(SimpleTestCase):
    def test_a_usable_pattern_has_no_error(self) -> None:
        for pattern in ("AST-{seq:05d}", "PO-{year}-{seq:05d}", "{seq}", "A" * 43 + "{seq}"):
            with self.subTest(pattern=pattern):
                self.assertIsNone(pattern_error(pattern))

    def test_an_unusable_pattern_says_why(self) -> None:
        cases = {
            "AST-{number}-{seq}": "Unknown pattern token",
            "AST-{year}": "must contain {seq}",
            "AST-{seq}-{seq:5d}": "may use braces",
            "PO-{year:05d}-{seq}": "may use braces",
            # 43 letters and 7 digits fit the 50-character column; 44 do not.
            "A" * 44 + "{seq}": "can exceed 50 characters",
            "{seq:051d}": "can exceed 50 characters",
        }
        for pattern, reason in cases.items():
            with self.subTest(pattern=pattern):
                self.assertIn(reason, pattern_error(pattern) or "")


class AllocateFromPatternTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()

    def allocate(self, pattern: str, on_date: datetime.date, count: int) -> list[str]:
        with tenant_context(self.tenant.id):
            return allocate_from_pattern(
                scope="po_number",
                pattern=pattern,
                tenant_id=self.tenant.id,
                on_date=on_date,
                count=count,
            )

    def test_a_batch_is_consecutive_and_a_new_year_starts_again(self) -> None:
        pattern = "PO-{year}-{seq:03d}"

        self.assertEqual(self.allocate(pattern, IN_2026, 2), ["PO-2026-001", "PO-2026-002"])
        self.assertEqual(self.allocate(pattern, IN_2026, 1), ["PO-2026-003"])
        self.assertEqual(self.allocate(pattern, IN_2027, 1), ["PO-2027-001"])
