"""Shared requests for the custody tests."""

from __future__ import annotations

import datetime

from apps.inventory_assets.models import AssetAssignment
from apps.inventory_assets.tests.base import ASSET_ASSIGNMENTS_URL, ASSETS_URL, AssetTestCase

VIEW, ASSIGN = "inventory.asset.view", "inventory.asset.assign"


class CustodyTestCase(AssetTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.today = self.tenant.local_date()
        self.yesterday = self.today - datetime.timedelta(days=1)
        self.tomorrow = self.today + datetime.timedelta(days=1)

    def assign(self, row, **body):
        return self.act(row, "assign", **({"assigned_on": self.today} | body))

    def bulk_assign(self, rows, **body):
        body = {"asset_ids": [row.pk for row in rows], "assigned_on": self.today} | body
        return self.client.post(f"{ASSETS_URL}:bulk-assign", body, format="json")

    def give_back(self, row: AssetAssignment, **body):
        body = {"returned_on": self.today, "condition": "good"} | body
        return self.client.post(f"{ASSET_ASSIGNMENTS_URL}/{row.pk}:return", body, format="json")
