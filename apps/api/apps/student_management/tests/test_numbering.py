"""Admission numbers keep their counter on the shared pattern code."""

from __future__ import annotations

import datetime

from django.test import TestCase
from django.utils import timezone

from apps.school_organization.tests.factories import CampusFactory, TenantFactory
from apps.student_management.models import Gender, Student
from apps.student_management.services import allocate_admission_number, create_student
from apps.student_management.tests.factories import DEFAULT_ADMISSION_DATE, StudentFactory
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantCounter, TenantSettings


class AdmissionNumberingTests(TestCase):
    def test_existing_counter_continues_after_the_move(self) -> None:
        tenant = TenantFactory()
        with tenant_context(tenant.id):
            TenantCounter.objects.create(
                tenant=tenant, scope="admission_number", series="2026-", next_value=42
            )

            number = allocate_admission_number(
                campus=CampusFactory(tenant=tenant),
                admission_date=datetime.date(2026, 8, 10),
                tenant_id=tenant.id,
            )

        self.assertEqual(number, "2026-0042")


class TypedAdmissionNumberTests(TestCase):
    """Numbers a school brings with it, beside the ones SchoolHub issues (`2026-0001`)."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_context(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant, code="MAIN")

    def create(self, first_name: str, **options) -> str:
        with tenant_context(self.tenant.id):
            return create_student(
                campus=self.campus,
                admission_date=DEFAULT_ADMISSION_DATE,
                date_of_birth=datetime.date(2015, 6, 1),
                first_name=first_name,
                last_name="Test",
                gender=Gender.UNSPECIFIED,
                actor_id=self.tenant.id,
                tenant_id=self.tenant.id,
                **options,
            ).admission_number

    def set_pattern(self, pattern: str) -> None:
        with tenant_context(self.tenant.id):
            TenantSettings.objects.update_or_create(
                tenant=self.tenant, defaults={"academic": {"admission_number_pattern": pattern}}
            )

    def existing(self, number: str, **options) -> None:
        with tenant_context(self.tenant.id):
            StudentFactory(
                tenant=self.tenant, campus=self.campus, admission_number=number, **options
            )

    def test_a_typed_number_moves_the_counter_past_it(self) -> None:
        self.assertEqual(self.create("One", admission_number="2026-0007"), "2026-0007")

        self.assertEqual(self.create("Two"), "2026-0008")

    def test_a_lower_typed_number_never_moves_it_back(self) -> None:
        self.create("One", admission_number="2026-0007")
        self.create("Two", admission_number="2026-0003")

        self.assertEqual(self.create("Three"), "2026-0008")

    def test_a_number_outside_the_pattern_leaves_the_counter(self) -> None:
        self.create("One", admission_number="GR/1999/77")

        self.assertEqual(self.create("Two"), "2026-0001")

    def test_after_a_pattern_change_numbering_jumps_past_the_highest(self) -> None:
        self.existing("ADM-1")
        self.existing("adm-40")
        self.set_pattern("ADM-{seq}")

        self.assertEqual([self.create("One"), self.create("Two")], ["ADM-41", "ADM-42"])

    def test_a_deleted_students_number_is_not_issued_again(self) -> None:
        self.existing("2026-0001", deleted_at=timezone.now())

        self.assertEqual(self.create("One"), "2026-0002")

    def test_a_deleted_students_number_can_be_typed(self) -> None:
        self.existing("2026-0001", deleted_at=timezone.now())

        self.assertEqual(self.create("One", admission_number="2026-0001"), "2026-0001")

    def test_a_typed_number_in_use_names_its_field(self) -> None:
        self.existing("GR-7")

        with self.assertRaises(DomainRuleViolation) as refused:
            self.create("One", admission_number="gr-7")

        self.assertEqual(
            refused.exception.detail,
            {"admission_number": "This admission number is already in use."},
        )

    def test_a_refused_typed_number_leaves_the_counter(self) -> None:
        self.existing("2026-0050")

        with self.assertRaises(DomainRuleViolation):
            self.create("One", admission_number="2026-0050")

        self.assertEqual(self.create("Two"), "2026-0001")

    def test_a_reserved_number_is_never_issued(self) -> None:
        reserved = frozenset({"2026-0001", "2026-0005"})

        self.assertEqual(self.create("One", reserved_numbers=reserved), "2026-0006")

    def test_a_pattern_without_seq_does_not_loop(self) -> None:
        self.set_pattern("STATIC")
        self.existing("STATIC")

        with tenant_context(self.tenant.id):
            number = allocate_admission_number(
                campus=self.campus,
                admission_date=DEFAULT_ADMISSION_DATE,
                tenant_id=self.tenant.id,
            )

        self.assertEqual(number, "STATIC")

    def test_another_schools_numbers_do_not_matter(self) -> None:
        other = TenantFactory()
        with tenant_context(other.id):
            StudentFactory(
                tenant=other, campus=CampusFactory(tenant=other), admission_number="2026-0001"
            )

        self.assertEqual(self.create("One", admission_number="2026-0001"), "2026-0001")
        with tenant_context(self.tenant.id):
            self.assertEqual(Student.objects.count(), 1)
