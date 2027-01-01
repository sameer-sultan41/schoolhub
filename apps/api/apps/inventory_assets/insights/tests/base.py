"""Shared set-up for the insight tests: both flags on, and a clock stopped at noon on 30 June."""

from __future__ import annotations

from typing import Any

from apps.inventory_assets.models import StockItem
from apps.inventory_assets.reports.tests.base import clock_at, moved, utc
from apps.inventory_assets.tests.base import StockTestCase
from apps.inventory_assets.tests.factories import enable_feature, stock_item

INSIGHTS_URL = "/api/v1/inventory/insights"
VIEW = "inventory.insight.view"
REORDER = "reorder"
MAINTENANCE = "maintenance"
FLAGS = {REORDER: "ai.inventory-reorder", MAINTENANCE: "ai.inventory-maintenance"}

NOW = utc(6, 30)
# Exactly 90 days before NOW: an item stocked here has the full history.
LONG_AGO = utc(4, 1)


class InsightTestCase(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW)
        for flag in FLAGS.values():
            enable_feature(self.tenant, flag)

    def get(self, kind: str, **params):
        with clock_at(NOW):
            return self.client.get(f"{INSIGHTS_URL}/{kind}", params)

    def rows(self, kind: str, **params) -> list[dict[str, Any]]:
        response = self.get(kind, **params)
        self.assertEqual(response.status_code, 200, response.content)
        rows: list[dict[str, Any]] = response.json()["data"]
        return rows

    def stocked_item(self, quantity, *, at=LONG_AGO, tenant=None, **fields) -> StockItem:
        """An item whose first movement added ``quantity`` at ``at``."""
        if tenant is None:
            fields.setdefault("campus", self.campus)
        item = stock_item(tenant or self.tenant, **fields)
        opening = {"increase": True, "reason": "Opening balance", "is_opening": True}
        moved(item, "adjustment", quantity, at=at, **opening)
        return item
