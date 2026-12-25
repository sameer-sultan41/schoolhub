"""The tile registry, and what a tile may count on when it is read."""

from __future__ import annotations

import datetime

from django.test import SimpleTestCase, TestCase

from apps.school_organization.tests.factories import TenantFactory, UserFactory
from core.reports.registry import registry
from core.reports.tests.support import VIEW_KEY, fake_tile, only_tiles
from core.reports.tiles import TileContext, tiles
from core.reports.types import Column
from core.tenancy.tests.clock import school_clock


class TileRegistryTests(SimpleTestCase):
    def test_a_declaration_that_cannot_work_is_refused(self) -> None:
        count = Column("overdue_loans", "integer")
        cases = {
            "a key without a module": {"key": "overdue"},
            "no figures": {"figures": ()},
            "a figure twice": {"figures": (count, count)},
            "a figure that is no number": {"figures": (Column("book_title", "text"),)},
        }
        for case, overrides in cases.items():
            with self.subTest(case), only_tiles(), self.assertRaises(ValueError):
                tiles.register(fake_tile(**overrides))

    def test_a_key_is_registered_once(self) -> None:
        with only_tiles(fake_tile()), self.assertRaises(ValueError):
            tiles.register(fake_tile())

    def test_each_tile_is_guarded_as_the_report_it_opens(self) -> None:
        self.assertTrue(tiles.all())
        for tile in tiles.all():
            with self.subTest(tile.key):
                report = registry.get(tile.report_key)
                self.assertEqual(tile.features, report.features)
                # The tile checks no other key, so its report may not need one.
                self.assertEqual((tile.view_key, ()), (report.view_key, report.also_keys))
                if report.period == "none":
                    self.assertIsNone(tile.report_period)


class TileContextTests(TestCase):
    def test_today_and_the_month_are_the_schools(self) -> None:
        tenant = TenantFactory()
        context = TileContext(user=UserFactory(tenant=tenant), tenant=tenant, view_key=VIEW_KEY)

        # Still 31 January in UTC.
        with school_clock(tenant, datetime.datetime(2028, 2, 1, 2)):
            self.assertEqual(context.today, datetime.date(2028, 2, 1))
            self.assertEqual(
                context.this_month, (datetime.date(2028, 2, 1), datetime.date(2028, 2, 29))
            )
