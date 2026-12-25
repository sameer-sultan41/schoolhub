"""What the database and the services refuse without the API in front of them."""

from __future__ import annotations

import uuid
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.inventory_assets.models import StockAdjustment, StockAudit, StockAuditItem
from apps.inventory_assets.stock_audits.services import (
    MALFORMED_COUNT,
    CountLine,
    enter_counts,
)
from apps.inventory_assets.tests.base import StockTestCase
from apps.inventory_assets.tests.factories import asset_category, campus, stock_audit, stock_item
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_context


class StockAuditDatabaseTests(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.item = stock_item(self.tenant, campus=self.campus, quantity=10)
        self.enterContext(tenant_context(self.tenant.id))

    def create(self, **fields) -> StockAudit:
        return StockAudit.objects.create(tenant=self.tenant, **{"campus": self.campus} | fields)

    def add_line(self, audit: StockAudit, **fields) -> StockAuditItem:
        fields = {"stock_audit": audit, "stock_item": self.item} | fields
        return StockAuditItem.objects.create(tenant=self.tenant, **fields)

    def assert_breaks(self, constraint: str, create, **fields) -> None:
        with self.assertRaisesRegex(IntegrityError, constraint), transaction.atomic():
            create(**fields)

    def test_the_database_keeps_one_open_audit_per_campus_and_category(self) -> None:
        ended = {"status": "canceled", "closed_at": timezone.now(), "closed_by": uuid.uuid4()}
        for category in (None, asset_category(self.tenant)):
            with self.subTest(category=category):
                self.create(asset_category=category)

                self.assert_breaks("stock_audits_one_open", self.create, asset_category=category)

                self.create(asset_category=category, **ended)
                self.create(asset_category=category, campus=campus(self.tenant))

    def test_the_database_keeps_an_end_with_its_status(self) -> None:
        end = {"closed_at": timezone.now(), "closed_by": uuid.uuid4()}
        cases = (
            {"status": "counting", "closed_at": end["closed_at"]},
            {"status": "counting", "closed_by": end["closed_by"]},
            {"status": "closed"},
            {"status": "closed", "closed_at": end["closed_at"]},
            {"status": "canceled", "closed_by": end["closed_by"]},
        )
        for fields in cases:
            with self.subTest(fields):
                self.assert_breaks("stock_audits_closing_complete", self.create, **fields)
        for status in ("closed", "canceled"):
            self.create(status=status, **end)

    def test_the_database_keeps_a_count_complete_and_not_negative(self) -> None:
        audit = self.create()
        count = {
            "expected_quantity": Decimal(10),
            "counted_quantity": Decimal(0),
            "counted_at": timezone.now(),
        }
        for missing in count:
            with self.subTest(missing=missing):
                self.assert_breaks(
                    "stock_audit_items_count_complete",
                    self.add_line,
                    audit=audit,
                    **count | {missing: None},
                )
        self.assert_breaks(
            "stock_audit_items_counted_not_negative",
            self.add_line,
            audit=audit,
            **count | {"counted_quantity": Decimal("-0.01")},
        )
        self.add_line(audit, **count)

    def test_the_database_keeps_an_item_once_per_audit(self) -> None:
        audit = self.create()
        self.add_line(audit)

        self.assert_breaks("stock_audit_items_item_unique", self.add_line, audit=audit)

        self.add_line(self.create(campus=campus(self.tenant)))

    def test_the_database_keeps_one_adjustment_per_audited_item(self) -> None:
        def adjust(audit: StockAudit | None) -> None:
            StockAdjustment.objects.create(
                tenant=self.tenant,
                stock_item=self.item,
                quantity_delta=Decimal(-1),
                reason="Count",
                requested_by=uuid.uuid4(),
                stock_audit=audit,
            )

        audit = self.create()
        adjust(audit)

        self.assert_breaks("stock_adjustments_audit_item_unique", adjust, audit=audit)

        adjust(self.create(campus=campus(self.tenant)))
        adjust(None)
        adjust(None)


class EnterCountsServiceTests(StockTestCase):
    def test_a_malformed_count_from_another_caller_is_refused(self) -> None:
        item = stock_item(self.tenant, quantity=10)
        audit = stock_audit(self.tenant, lines=[(item, None)])

        def enter(quantity: str) -> None:
            line = CountLine(item.pk, Decimal(quantity))
            with tenant_context(self.tenant.id):
                enter_counts(audit, lines=[line], actor_id=uuid.uuid4())

        for quantity in ("-1", "1.005"):
            with self.subTest(quantity), self.assertRaises(DomainRuleViolation) as refusal:
                enter(quantity)
            self.assertEqual(
                refusal.exception.detail, {"items.0.counted_quantity": MALFORMED_COUNT}
            )
        self.assertIsNone(self.sheet_line(audit, item).counted_quantity)
        enter("1.5")
        self.assertEqual(self.sheet_line(audit, item).counted_quantity, Decimal("1.5"))
