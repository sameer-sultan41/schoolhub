"""The data step of `0026_stock_movement_is_opening`, called against today's models."""

from __future__ import annotations

import importlib
import uuid
from decimal import Decimal
from typing import Any

from django.apps import apps as django_apps
from django.db import ProgrammingError, connection, transaction

from apps.inventory_assets.models import StockItem
from apps.inventory_assets.stock_movements.services import post_movement
from apps.inventory_assets.tests.base import StockTestCase
from apps.inventory_assets.tests.factories import TenantFactory, stock_item
from core.tenancy.context import TENANT_GUC, tenant_context

OPENING: dict[str, Any] = {"increase": True, "reason": "Opening balance"}


class OpeningMarkerTests(StockTestCase):
    def mark(self) -> None:
        migration = importlib.import_module(
            "apps.inventory_assets.migrations.0026_stock_movement_is_opening"
        )
        migration.mark_opening_balances(django_apps, None)

    def marks(self, item: StockItem) -> list[bool]:
        return [movement.is_opening for movement in self.movements_of(item)]

    def test_only_the_opening_balance_is_marked(self) -> None:
        opened = stock_item(self.tenant)
        # As an opening balance was posted before the marker, then the same reason typed later.
        self.post(opened, "adjustment", 10, **OPENING)
        self.post(opened, "adjustment", 2, **OPENING)
        counted, approved, requested = (stock_item(self.tenant) for _ in range(3))
        self.post(counted, "adjustment", 10, increase=True, reason="Counted again")
        self.post(approved, "adjustment", 10, reference="an adjustment's id", **OPENING)
        self.post(requested, "adjustment", 10, request_key="key-1", **OPENING)

        self.mark()

        self.assertEqual(self.marks(opened), [True, False])
        for item in (counted, approved, requested):
            self.assertEqual(self.marks(item), [False])

    def test_every_school_is_marked_and_the_binding_restored(self) -> None:
        other = TenantFactory()
        theirs = stock_item(other)
        with tenant_context(other.id):
            post_movement(
                item_id=theirs.pk,
                movement_type="adjustment",
                quantity=Decimal(10),
                actor_id=uuid.uuid4(),
                **OPENING,
            )

        with tenant_context(self.tenant.id), connection.cursor() as cursor:
            self.mark()
            cursor.execute("SELECT current_setting(%s, true)", [TENANT_GUC])
            self.assertEqual(cursor.fetchone()[0], str(self.tenant.id))

        with tenant_context(other.id):
            self.assertTrue(theirs.movements.get().is_opening)

    def test_the_ledger_is_append_only_again_afterwards(self) -> None:
        self.mark()

        with (
            tenant_context(self.tenant.id),
            self.assertRaisesRegex(ProgrammingError, "permission denied"),
            transaction.atomic(),
            connection.cursor() as cursor,
        ):
            cursor.execute("UPDATE stock_movements SET is_opening = true")
