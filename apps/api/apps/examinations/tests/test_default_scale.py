"""The grading scale a new school starts with (`ensure_default_grading_scale`)."""

from __future__ import annotations

from rest_framework.test import APITestCase

from apps.examinations.models import GradingScale
from apps.examinations.services import ensure_default_grading_scale
from apps.examinations.tests.factories import GradingScaleFactory, TenantFactory
from core.tenancy.context import tenant_context


class DefaultGradingScaleTests(APITestCase):
    def setUp(self) -> None:
        self.tenant = TenantFactory()

    def test_a_second_call_adds_nothing(self) -> None:
        with tenant_context(self.tenant.pk):
            first = ensure_default_grading_scale(tenant_id=self.tenant.pk, actor_id=None)
            again = ensure_default_grading_scale(tenant_id=self.tenant.pk, actor_id=None)

            self.assertIsNone(again)
            self.assertEqual(list(GradingScale.objects.all()), [first])

    def test_a_school_with_its_own_scale_keeps_only_that(self) -> None:
        with tenant_context(self.tenant.pk):
            own = GradingScaleFactory(tenant=self.tenant)

            self.assertIsNone(ensure_default_grading_scale(tenant_id=self.tenant.pk, actor_id=None))
            self.assertEqual(list(GradingScale.objects.all()), [own])

    def test_another_schools_scale_does_not_count(self) -> None:
        other = TenantFactory()
        with tenant_context(other.pk):
            GradingScaleFactory(tenant=other)

        with tenant_context(self.tenant.pk):
            self.assertIsNotNone(
                ensure_default_grading_scale(tenant_id=self.tenant.pk, actor_id=None)
            )
