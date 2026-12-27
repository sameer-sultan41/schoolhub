"""The inventory reports in the reporting catalog: the same rows as `/inventory/reports`."""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.utils import timezone

from apps.inventory_assets.models import StockItem, StockItemStatus
from apps.inventory_assets.reports.serializers import ROW_SERIALIZERS
from apps.inventory_assets.reports.tests.base import (
    EDGES,
    EXPORT,
    REPORTS_URL,
    VIEW,
    ReportTestCase,
    fill_campus,
    moved,
    stocked,
    utc,
)
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    UserFactory,
    asset,
    asset_category,
    campus,
    disable_feature,
    enable_feature,
    grant,
    stock_item,
)
from core.rbac.models import RecordScope
from core.reports import options
from core.reports.tests.parity import CatalogParityTests, ParityCase, TileCase
from core.reports.tiles import TileContext, tiles
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock

CATALOG_URL = "/api/v1/reports"
HOME_URL = "/api/v1/dashboards/home"
PERIOD = {"start_date": datetime.date(2026, 1, 1), "end_date": datetime.date(2030, 1, 1)}
QUERY_NAMES = {
    "campus": "campus_id",
    "asset_category": "asset_category_id",
    "start_date": "date_from",
    "end_date": "date_to",
}
INVENTORY_REPORTS = [
    "inventory.asset-register",
    "inventory.audit-variance",
    "inventory.maintenance-cost",
    "inventory.procurement",
    "inventory.procurement-spend",
    "inventory.stock-consumption",
    "inventory.stock-valuation",
]
REORDER_LEVEL = Decimal(5)
#: The quantity held of each item that has the reorder level above.
WATCHED = {"North chalk": 5, "North glue": 6, "South chalk": 4}


class InventoryCatalogParityTests(CatalogParityTests, ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.here, self.south = self.campus, campus(self.tenant)
        self.added = 0
        fill_campus(self.tenant, self.here, "North")
        fill_campus(self.tenant, self.south, "South")
        self.category = asset_category(self.tenant)
        asset(self.tenant, campus=self.here, asset_category=self.category)  # in store
        for name, quantity in WATCHED.items():
            place = self.here if name.startswith("North") else self.south
            stock_item(
                self.tenant,
                campus=place,
                name=name,
                quantity=quantity,
                reorder_level=REORDER_LEVEL,
            )

    def add_rows(self) -> None:
        self.added += 1
        fill_campus(self.tenant, self.here, f"Added{self.added}")

    def parity_cases(self) -> list[ParityCase]:
        place = {"campus": self.here.pk}
        assets = {**place, "asset_category": self.category.pk, "status": "in_store"}
        today = {"as_of": self.tenant.local_date()}
        item = frozenset({"stock_item_id"})
        return [
            ParityCase("inventory.asset-register", {}, assets),
            ParityCase("inventory.stock-valuation", today, place, item),
            ParityCase("inventory.stock-consumption", PERIOD, place, item | {"department_id"}),
            ParityCase("inventory.procurement", PERIOD, place, frozenset({"supplier_id"})),
            ParityCase(
                "inventory.procurement-spend", PERIOD, place, frozenset({"expense_category_id"})
            ),
            ParityCase("inventory.audit-variance", PERIOD, place, item | {"stock_audit_id"}),
            ParityCase("inventory.maintenance-cost", PERIOD, place),
        ]

    def tile_cases(self) -> list[TileCase]:
        def low(rows, totals) -> dict[str, int]:
            held = [Decimal(row["quantity"]) for row in rows if row["item"] in WATCHED]
            return {"low_stock_items": sum(quantity <= REORDER_LEVEL for quantity in held)}

        return [TileCase("inventory.low-stock", low)]

    def _query(self, case: ParityCase) -> tuple[str, dict[str, str]]:
        """The source's report and its filters."""
        filters = {QUERY_NAMES.get(name, name): str(value) for name, value in case.filters.items()}
        return case.key.removeprefix("inventory."), filters

    def _answer(self, client, case):
        kind, filters = self._query(case)
        response = client.get(f"{REPORTS_URL}/{kind}", filters)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def source_rows(self, client, case):
        return self._answer(client, case)["data"]

    def source_totals(self, client, case):
        return self._answer(client, case)["meta"]["totals"]

    def request_source_export(self, client, case):
        kind, filters = self._query(case)
        return client.post(f"{REPORTS_URL}/{kind}:export", filters, format="json")

    def as_wire_rows(self, case, rows):
        kind, _ = self._query(case)
        return ROW_SERIALIZERS[kind](rows, many=True).data


class InventoryCatalogRunTests(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.reports")
        self.allow(EXPORT, "reports.report.run", "reports.report.export", "reports.dashboard.view")

    def ask(self, action: str, day: str, **body):
        period = {"name": "custom", "date": day}
        return self.client.post(
            f"{CATALOG_URL}/inventory.stock-valuation:{action}",
            {"period": period, **body},
            format="json",
        )

    def test_future_valuation_date_refused(self) -> None:
        # 02:00 on 1 September in Karachi is still 31 August in UTC.
        with school_clock(self.tenant, datetime.datetime(2026, 9, 1, 2)):
            self.assertEqual(self.ask("run", "2026-09-01").status_code, 200)
            self.assertEqual(self.ask("export", "2026-09-01", format="csv").status_code, 202)

            self.assert_refused(self.ask("run", "2026-09-02"), "period")
            # Before the job starts, or its file would only fail later.
            self.assert_refused(self.ask("export", "2026-09-02", format="csv"), "period")

    def rows(self, response) -> list[dict]:
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]["rows"]

    def test_valuation_leaves_out_stock_added_after_its_date(self) -> None:
        paper = stock_item(self.tenant, campus=self.campus)
        stocked(paper, 5, "2.00", at=utc(6, 5))
        stocked(paper, 7, "2.00", at=utc(6, 20))

        rows = self.rows(self.ask("run", "2026-06-10"))

        self.assertEqual([row["quantity"] for row in rows], ["5.00"])

    def test_a_period_covers_the_schools_local_days(self) -> None:
        self.use_karachi_time()
        for name, moment in EDGES.items():
            item = stock_item(self.tenant, campus=self.campus, name=name)
            stocked(item, 5, "2.00", at=utc(6, 1))
            moved(item, "issue_out", 1, at=moment)

        day = "2026-06-10"
        response = self.client.post(
            f"{CATALOG_URL}/inventory.stock-consumption:run",
            {"period": {"name": "custom", "start_date": day, "end_date": day}},
            format="json",
        )

        self.assertCountEqual(
            [row["item"] for row in self.rows(response)], ["first moment", "last second"]
        )

    def test_module_off_hides_the_reports_and_the_figure(self) -> None:
        self.assertEqual(self.keys(CATALOG_URL), INVENTORY_REPORTS)
        self.assertEqual(self.keys(HOME_URL), ["inventory.low-stock"])

        disable_feature(self.tenant, "module.inventory")

        self.assertEqual(self.keys(CATALOG_URL), [])
        self.assertEqual(self.keys(HOME_URL), [])
        refused = self.ask("run", self.tenant.local_date().isoformat())
        self.assertEqual(refused.status_code, 403)
        self.assertEqual(refused.json()["error"]["code"], "module_disabled")

    def keys(self, url: str) -> list[str]:
        response = self.client.get(url)
        self.assertEqual(response.status_code, 200, response.content)
        return [row["key"] for row in response.json()["data"]]


class LowStockTileTests(ReportTestCase):
    def low_stock(self) -> int:
        tile = tiles.get("inventory.low-stock")
        with tenant_context(self.tenant.pk):
            figures = tile.value(
                TileContext(user=self.user, tenant=self.tenant, view_key=tile.view_key)
            )
        count = figures["low_stock_items"]
        assert isinstance(count, int)
        return count

    def stock(self, quantity: str) -> StockItem:
        return stock_item(
            self.tenant, campus=self.campus, quantity=quantity, reorder_level=REORDER_LEVEL
        )

    def test_an_item_at_exactly_its_reorder_level_is_low(self) -> None:
        self.stock("5.01")
        self.assertEqual(self.low_stock(), 0)

        self.stock("5.00")
        self.assertEqual(self.low_stock(), 1)

    def test_a_deleted_item_is_not_counted(self) -> None:
        item = self.stock("1.00")
        self.assertEqual(self.low_stock(), 1)

        with tenant_context(self.tenant.pk):
            StockItem.objects.filter(pk=item.pk).update(deleted_at=timezone.now())

        self.assertEqual(self.low_stock(), 0)

    def test_an_inactive_item_is_not_counted(self) -> None:
        self.stock("1.00")
        inactive = self.stock("1.00")
        self.assertEqual(self.low_stock(), 2)

        with tenant_context(self.tenant.pk):
            StockItem.objects.filter(pk=inactive.pk).update(status=StockItemStatus.INACTIVE)

        self.assertEqual(self.low_stock(), 1)


class AssetCategoryOptionTests(ReportTestCase):
    def category_labels(self, user, search: str = "") -> list[str]:
        with tenant_context(self.tenant.pk):
            found = options.search(
                "asset-category", user=user, permission=VIEW, search=search, limit=10
            )
        return [option.label for option in found]

    def test_every_reader_sees_the_schools_whole_list_with_parents(self) -> None:
        furniture = asset_category(self.tenant, name="Furniture")
        asset_category(self.tenant, name="Chairs", parent=furniture)
        asset_category(self.tenant, name="Vehicles")
        asset_category(self.tenant, name="Removed", deleted_at=timezone.now())
        campus_reader, nobody = UserFactory(tenant=self.tenant), UserFactory(tenant=self.tenant)
        grant(campus_reader, VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        both = ["Furniture / Chairs", "Furniture"]
        self.assertEqual(self.category_labels(campus_reader), [*both, "Vehicles"])
        self.assertEqual(self.category_labels(campus_reader, "chair"), ["Furniture / Chairs"])
        # The label shows the parent, so its name finds the child too.
        self.assertEqual(self.category_labels(campus_reader, "furniture"), both)
        self.assertEqual(self.category_labels(nobody), [])

    def test_another_schools_category_is_not_a_choice(self) -> None:
        ours, theirs = asset_category(self.tenant), asset_category(TenantFactory())

        with tenant_context(self.tenant.pk):
            found = [
                options.resolve("asset-category", user=self.user, permission=VIEW, id=row.pk)
                for row in (ours, theirs)
            ]

        self.assertEqual([option and option.label for option in found], [ours.name, None])
