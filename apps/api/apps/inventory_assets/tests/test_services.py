"""The supplier functions library and transport import, and the database constraints."""

from __future__ import annotations

import uuid
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone

from apps.inventory_assets.constraints import refuse_duplicate
from apps.inventory_assets.models import SupplierStatus
from apps.inventory_assets.services import SupplierSummary, resolve_supplier, supplier_summaries
from apps.inventory_assets.tests.factories import TenantFactory, asset_category, supplier
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_context


class ResolveSupplierTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()

    def refusal(self, supplier_id: uuid.UUID, **kwargs) -> DomainRuleViolation:
        with tenant_context(self.tenant.id), self.assertRaises(DomainRuleViolation) as caught:
            resolve_supplier(tenant_id=self.tenant.id, supplier_id=supplier_id, **kwargs)
        return caught.exception

    def test_an_active_supplier_is_returned(self) -> None:
        active = supplier(self.tenant)

        with tenant_context(self.tenant.id):
            found = resolve_supplier(tenant_id=self.tenant.id, supplier_id=active.pk)

        self.assertEqual(found, active)

    def test_inactive_supplier_cannot_be_resolved(self) -> None:
        inactive = supplier(self.tenant, status=SupplierStatus.INACTIVE)

        self.assertEqual(set(self.refusal(inactive.pk).detail), {"supplier_id"})

    def test_missing_foreign_deleted_and_inactive_suppliers_get_one_answer(self) -> None:
        cases = {
            "foreign": supplier(TenantFactory()).pk,
            "deleted": supplier(self.tenant, deleted_at=timezone.now()).pk,
            "inactive": supplier(self.tenant, status=SupplierStatus.INACTIVE).pk,
        }
        missing = self.refusal(uuid.uuid4()).detail
        for name, supplier_id in cases.items():
            with self.subTest(name):
                self.assertEqual(self.refusal(supplier_id).detail, missing)

    def test_the_refusal_names_the_callers_field(self) -> None:
        refused = self.refusal(uuid.uuid4(), field="vendor_id")

        self.assertEqual(set(refused.detail), {"vendor_id"})


class SupplierSummariesTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()

    def test_supplier_summaries_runs_one_query_for_many_ids(self) -> None:
        ids = [supplier(self.tenant).pk for _ in range(3)]

        with tenant_context(self.tenant.id), self.assertNumQueries(1):
            found = supplier_summaries(supplier_ids=ids)

        self.assertEqual(set(found), set(ids))

    def test_a_summary_keeps_a_supplier_that_is_no_longer_usable(self) -> None:
        active = supplier(self.tenant, name="Active", phone="042-1", email="a@example.com")
        inactive = supplier(self.tenant, name="Inactive", status=SupplierStatus.INACTIVE)
        deleted = supplier(self.tenant, name="Deleted", deleted_at=timezone.now())
        foreign = supplier(TenantFactory())

        with tenant_context(self.tenant.id):
            found = supplier_summaries(
                supplier_ids=[active.pk, inactive.pk, deleted.pk, foreign.pk]
            )

        self.assertEqual(
            found,
            {
                active.pk: SupplierSummary(active.pk, "Active", "042-1", "a@example.com", True),
                inactive.pk: SupplierSummary(inactive.pk, "Inactive", None, None, False),
                deleted.pk: SupplierSummary(deleted.pk, "Deleted", None, None, False),
            },
        )


class DepreciationRateConstraintTests(TestCase):
    def test_the_database_refuses_a_rate_outside_0_to_100(self) -> None:
        tenant = TenantFactory()
        for rate in ("-0.01", "100.01"):
            with (
                self.subTest(rate),
                self.assertRaisesRegex(IntegrityError, "asset_categories_depreciation_rate_range"),
                transaction.atomic(),
            ):
                asset_category(tenant, depreciation_rate=Decimal(rate))
        for allowed in (None, Decimal(0), Decimal(100)):
            with self.subTest(allowed):
                asset_category(tenant, depreciation_rate=allowed)


class RefuseDuplicateTests(TestCase):
    def test_a_violation_of_another_constraint_is_not_renamed(self) -> None:
        tenant = TenantFactory()
        supplier(tenant, name="Paper House")

        with (
            self.assertRaises(IntegrityError),
            refuse_duplicate("asset_categories_name_unique", field="name", message="Taken."),
        ):
            supplier(tenant, name="Paper House")
