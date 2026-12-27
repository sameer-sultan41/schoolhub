"""Gapless allocation (core/tenancy/sequences.py)."""

from __future__ import annotations

import uuid

from django.test import SimpleTestCase, TestCase

from apps.school_organization.tests.factories import TenantFactory
from core.tenancy.context import tenant_context
from core.tenancy.sequences import advance_past, allocate_number, allocate_numbers


class AllocationGuardTests(SimpleTestCase):
    def test_outside_a_transaction_it_refuses(self) -> None:
        with self.assertRaises(RuntimeError):
            allocate_numbers(scope="s", series="", tenant_id=uuid.uuid4(), count=1)

    def test_advancing_outside_a_transaction_is_refused(self) -> None:
        with self.assertRaises(RuntimeError):
            advance_past(scope="s", series="", tenant_id=uuid.uuid4(), value=1)

    def test_a_count_below_one_is_refused(self) -> None:
        for count in (0, -1):
            with self.subTest(count=count), self.assertRaises(ValueError):
                allocate_numbers(scope="s", series="", tenant_id=uuid.uuid4(), count=count)


class AllocateNumbersTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()

    def allocate(self, count: int, *, series: str = "A") -> list[int]:
        with tenant_context(self.tenant.id):
            return list(
                allocate_numbers(scope="test", series=series, tenant_id=self.tenant.id, count=count)
            )

    def test_allocate_numbers_returns_consecutive_values_and_the_next_call_continues(self) -> None:
        self.assertEqual(self.allocate(3), [1, 2, 3])
        self.assertEqual(self.allocate(2), [4, 5])
        self.assertEqual(self.allocate(1, series="B"), [1])

    def test_allocate_number_shares_the_same_counter(self) -> None:
        self.allocate(2)

        with tenant_context(self.tenant.id):
            value = allocate_number(scope="test", series="A", tenant_id=self.tenant.id)

        self.assertEqual(value, 3)
        self.assertEqual(self.allocate(1), [4])

    def test_at_least_ahead_of_the_counter_moves_a_whole_batch_forward(self) -> None:
        with tenant_context(self.tenant.id):
            values = allocate_numbers(
                scope="test", series="A", tenant_id=self.tenant.id, count=3, at_least=10
            )

        self.assertEqual(list(values), [10, 11, 12])
        self.assertEqual(self.allocate(1), [13])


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

    def test_advance_past_moves_forward_and_never_back(self) -> None:
        for value in (5, 2):
            with tenant_context(self.tenant.id):
                advance_past(scope="test", series="", tenant_id=self.tenant.pk, value=value)

        self.assertEqual(self.allocate(), 6)
