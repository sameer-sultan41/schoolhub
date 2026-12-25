"""Tests for the gapless per-tenant counter (core/tenancy/sequences.py)."""

from __future__ import annotations

from django.test import TestCase

from apps.school_organization.tests.factories import TenantFactory
from core.tenancy.context import tenant_context
from core.tenancy.sequences import allocate_number


class AllocateNumberTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()

    def allocate(self, **options) -> int:
        with tenant_context(self.tenant.id):
            return allocate_number(scope="test", series="", tenant_id=self.tenant.pk, **options)

    def test_without_at_least_numbers_run_from_one(self) -> None:
        self.assertEqual([self.allocate() for _ in range(3)], [1, 2, 3])

    def test_at_least_ahead_of_the_counter_skips_forward(self) -> None:
        self.assertEqual(self.allocate(), 1)

        self.assertEqual(self.allocate(at_least=10), 10)
        self.assertEqual(self.allocate(), 11)

    def test_at_least_behind_the_counter_is_ignored(self) -> None:
        self.assertEqual(self.allocate(at_least=10), 10)

        self.assertEqual(self.allocate(at_least=4), 11)
        self.assertEqual(self.allocate(), 12)
