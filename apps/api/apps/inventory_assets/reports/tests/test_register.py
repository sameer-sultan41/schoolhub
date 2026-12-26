"""`GET /inventory/reports/asset-register`."""

from __future__ import annotations

import datetime
from decimal import Decimal

from apps.inventory_assets.models import AssetStatus
from apps.inventory_assets.reports.services import ASSET_REGISTER
from apps.inventory_assets.reports.tests.base import ReportTestCase
from apps.inventory_assets.tests.factories import (
    asset,
    asset_category,
    assignment,
    disposed_asset,
    returned_assignment,
    room,
    staff_member,
    supplier,
)


class RegisterReportTests(ReportTestCase):
    def test_register_value_excludes_disposed_and_lost(self) -> None:
        asset(self.tenant, asset_tag="A-1", purchase_cost=Decimal("100.00"))
        disposed_asset(self.tenant, asset_tag="A-2", purchase_cost=Decimal("250.00"))
        asset(
            self.tenant,
            asset_tag="A-3",
            status=AssetStatus.LOST,
            purchase_cost=Decimal("75.50"),
        )
        asset(self.tenant, asset_tag="A-4", purchase_cost=None)

        body = self.report(ASSET_REGISTER)

        self.assertEqual(
            [(row["asset_tag"], row["purchase_cost"], row["value"]) for row in body["data"]],
            [
                ("A-1", "100.00", "100.00"),
                ("A-2", "250.00", "0.00"),
                ("A-3", "75.50", "0.00"),
                ("A-4", None, None),
            ],
        )
        self.assertEqual(body["meta"]["totals"], {"purchase_cost": "425.50", "value": "100.00"})

    def test_a_row_names_every_relation_of_the_asset(self) -> None:
        held = asset(
            self.tenant,
            campus=self.campus,
            asset_tag="LAP-1",
            name="Laptop",
            status=AssetStatus.ASSIGNED,
            condition="fair",
            asset_category=asset_category(self.tenant, name="Computers"),
            supplier=supplier(self.tenant, name="Acme"),
            purchase_date=datetime.date(2026, 5, 4),
            purchase_cost=Decimal("900.00"),
        )
        holder = staff_member(self.tenant, first_name="Sana", last_name="Malik")
        assignment(self.tenant, asset=held, staff=holder)

        self.assertEqual(
            self.report(ASSET_REGISTER)["data"],
            [
                {
                    "asset_tag": "LAP-1",
                    "name": "Laptop",
                    "category": "Computers",
                    "campus": self.campus.name,
                    "status": "assigned",
                    "condition": "fair",
                    "holder": "Sana Malik",
                    "supplier": "Acme",
                    "purchase_date": "2026-05-04",
                    "purchase_cost": "900.00",
                    "value": "900.00",
                }
            ],
        )

    def test_the_holder_is_who_has_the_asset_now(self) -> None:
        lab = room(self.tenant, campus=self.campus, name="Lab 4")
        in_room = asset(self.tenant, asset_tag="A-1", status=AssetStatus.ASSIGNED)
        assignment(self.tenant, asset=in_room, room=lab)
        returned_assignment(self.tenant, asset=asset(self.tenant, asset_tag="A-2"))

        rows = self.columns(ASSET_REGISTER, "asset_tag", "holder")

        self.assertEqual([tag for tag, _ in rows], ["A-1", "A-2"])
        self.assertIn("Lab 4", rows[0][1])
        self.assertEqual(rows[1][1], "")

    def test_each_filter_narrows_the_register(self) -> None:
        category = asset_category(self.tenant)
        holder = staff_member(self.tenant, campus=self.campus)
        wanted = asset(
            self.tenant,
            campus=self.campus,
            asset_tag="WANTED",
            asset_category=category,
            status=AssetStatus.ASSIGNED,
        )
        assignment(self.tenant, asset=wanted, staff=holder)
        other = asset(self.tenant, asset_tag="OTHER", asset_category=asset_category(self.tenant))
        # The same holder gave this one back, so it is no longer theirs.
        returned_assignment(self.tenant, asset=other, staff=holder)

        self.assertEqual(self.columns(ASSET_REGISTER, "asset_tag"), [("OTHER",), ("WANTED",)])
        for name, value in {
            "campus_id": self.campus.pk,
            "asset_category_id": category.pk,
            "status": "assigned",
            "holder_staff_id": holder.pk,
        }.items():
            with self.subTest(filter=name):
                rows = self.columns(ASSET_REGISTER, "asset_tag", **{name: value})
                self.assertEqual(rows, [("WANTED",)])
