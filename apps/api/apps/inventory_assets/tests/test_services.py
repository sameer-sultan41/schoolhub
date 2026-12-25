"""The supplier and asset functions library and transport import, and the database constraints."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone

from apps.inventory_assets.constraints import refuse_duplicate
from apps.inventory_assets.models import (
    AssetStatus,
    AssigneeType,
    AssignmentStatus,
    MaintenanceStatus,
    ReturnCondition,
    SupplierStatus,
)
from apps.inventory_assets.services import (
    AssetSummary,
    SupplierSummary,
    asset_summaries,
    resolve_supplier,
    supplier_summaries,
)
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    asset,
    asset_category,
    assignment,
    disposed_asset,
    finished_repair,
    maintenance,
    returned_assignment,
    room,
    staff_member,
    supplier,
)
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
                inactive.pk: SupplierSummary(inactive.pk, "Inactive", "", "", False),
                deleted.pk: SupplierSummary(deleted.pk, "Deleted", "", "", False),
            },
        )


class AssetSummariesTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()

    def test_asset_summaries_runs_one_query_for_many_ids(self) -> None:
        ids = [assignment(self.tenant).asset_id for _ in range(3)]

        with tenant_context(self.tenant.id), self.assertNumQueries(1):
            found = asset_summaries(asset_ids=ids)

        self.assertEqual(set(found), set(ids))

    def test_a_summary_keeps_an_asset_that_has_left_the_register(self) -> None:
        stored = asset(self.tenant, asset_tag="A-1", name="Bus")
        disposed = disposed_asset(self.tenant, asset_tag="A-2", name="Van")
        deleted = asset(self.tenant, asset_tag="A-3", name="Car", deleted_at=timezone.now())
        foreign = asset(TenantFactory())

        with tenant_context(self.tenant.id):
            found = asset_summaries(asset_ids=[stored.pk, disposed.pk, deleted.pk, foreign.pk])

        self.assertEqual(
            found,
            {
                stored.pk: AssetSummary(
                    stored.pk, "A-1", "Bus", "in_store", stored.campus_id, None
                ),
                disposed.pk: AssetSummary(
                    disposed.pk, "A-2", "Van", "disposed", disposed.campus_id, None
                ),
                deleted.pk: AssetSummary(
                    deleted.pk, "A-3", "Car", "in_store", deleted.campus_id, None
                ),
            },
        )

    def test_a_summary_names_the_staff_member_holding_the_asset_now(self) -> None:
        held = assignment(self.tenant)
        returned = returned_assignment(self.tenant)
        in_room = assignment(self.tenant, room=room(self.tenant))
        ids = [held.asset_id, returned.asset_id, in_room.asset_id]

        with tenant_context(self.tenant.id):
            found = asset_summaries(asset_ids=ids)

        self.assertEqual([found[pk].holder_staff_id for pk in ids], [held.staff_id, None, None])


class AssetConstraintTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()

    def test_the_database_refuses_a_disposal_without_its_details(self) -> None:
        for missing in ({"disposed_on": None}, {"disposed_by": None}, {"disposal_reason": ""}):
            with (
                self.subTest(missing),
                self.assertRaisesRegex(IntegrityError, "assets_disposed_has_details"),
                transaction.atomic(),
            ):
                disposed_asset(self.tenant, **missing)

        disposed_asset(self.tenant)
        asset(self.tenant, status=AssetStatus.LOST)

    def test_the_database_refuses_a_repeated_tag_even_of_a_deleted_asset(self) -> None:
        asset(self.tenant, asset_tag="A-1")
        asset(self.tenant, asset_tag="A-2", deleted_at=timezone.now())
        for tag in ("A-1", "A-2"):
            with (
                self.subTest(tag),
                self.assertRaisesRegex(IntegrityError, "assets_tag_unique"),
                transaction.atomic(),
            ):
                asset(self.tenant, asset_tag=tag)

        asset(TenantFactory(), asset_tag="A-1")


class ConstraintTestCase(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()

    def assert_violates(self, constraint: str, make, **fields) -> None:
        with (
            self.subTest(constraint, **fields),
            self.assertRaisesRegex(IntegrityError, constraint),
            transaction.atomic(),
        ):
            make(self.tenant, **fields)


class AssignmentConstraintTests(ConstraintTestCase):
    def test_the_database_allows_one_active_assignment_per_asset(self) -> None:
        row = asset(self.tenant, status=AssetStatus.ASSIGNED)
        returned_assignment(self.tenant, asset=row)
        returned_assignment(self.tenant, asset=row)
        assignment(self.tenant, asset=row)

        self.assert_violates("asset_assignments_active_unique", assignment, asset=row)

    def test_the_database_wants_the_one_holder_the_type_names(self) -> None:
        teacher, lab = staff_member(self.tenant), room(self.tenant)
        staff, in_room = AssigneeType.STAFF, AssigneeType.ROOM
        for fields in (
            {"assignee_type": staff, "staff": None},
            {"assignee_type": staff, "staff": teacher, "room": lab},
            {"assignee_type": in_room, "staff": teacher, "room": lab},
            {"assignee_type": in_room, "staff": teacher},
        ):
            self.assert_violates("asset_assignments_one_holder", assignment, **fields)

        assignment(self.tenant, staff=teacher)
        assignment(self.tenant, room=lab)

    def test_the_database_wants_return_details_on_a_returned_row_only(self) -> None:
        name = "asset_assignments_return_matches_status"
        self.assert_violates(name, returned_assignment, returned_on=None)
        self.assert_violates(name, returned_assignment, condition_on_return="")
        self.assert_violates(name, returned_assignment, status=AssignmentStatus.ACTIVE)
        self.assert_violates(name, assignment, condition_on_return=ReturnCondition.GOOD)

    def test_the_database_refuses_dates_before_the_assignment(self) -> None:
        given = datetime.date(2026, 6, 5)
        before = datetime.date(2026, 6, 4)
        cases = (
            ("asset_assignments_due_after_assigned", assignment, "due_back_on"),
            ("asset_assignments_returned_after_assigned", returned_assignment, "returned_on"),
        )
        for constraint, make, field in cases:
            self.assert_violates(constraint, make, assigned_on=given, **{field: before})
            make(self.tenant, assigned_on=given, **{field: given})


class MaintenanceConstraintTests(ConstraintTestCase):
    def test_the_database_refuses_a_negative_amount(self) -> None:
        for field in ("cost", "tax_amount"):
            self.assert_violates(
                "asset_maintenance_amounts_not_negative", maintenance, **{field: Decimal("-0.01")}
            )
            maintenance(self.tenant, **{field: Decimal(0)})

    def test_the_database_wants_both_dates_on_a_completed_record(self) -> None:
        name = "asset_maintenance_completed_has_dates"
        self.assert_violates(name, finished_repair, performed_on=None)
        self.assert_violates(name, finished_repair, finished_at=None)
        self.assert_violates(name, maintenance, status=MaintenanceStatus.COMPLETED)

        finished_repair(self.tenant)

    def test_the_database_wants_the_next_due_date_after_the_work(self) -> None:
        done = datetime.date(2026, 6, 5)
        self.assert_violates(
            "asset_maintenance_due_after_performed",
            finished_repair,
            performed_on=done,
            next_due_on=done,
        )

        finished_repair(self.tenant, performed_on=done, next_due_on=datetime.date(2026, 6, 6))
        maintenance(self.tenant, next_due_on=done)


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
