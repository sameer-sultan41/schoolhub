"""`/dashboards/home`: who sees which figure, in what order, and what a figure answers."""

from __future__ import annotations

from decimal import Decimal

from django.test import TestCase

from apps.fees_finance.tests.factories import disable_feature, enable_feature
from apps.reporting_analytics.dashboards.layout import ROLE_TILES, in_role_order
from apps.reporting_analytics.permissions import ALL_STAFF
from apps.reporting_analytics.tests.base import RUN, ReportingTestCase
from apps.school_organization.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
    grant_default_role,
)
from core.reports.tests.support import (
    ALSO_KEY,
    SOURCE_FEATURE,
    VIEW_KEY,
    fake_report,
    fake_tile,
    only_reports,
    only_tiles,
)
from core.reports.tiles import tiles
from core.reports.types import Column

HOME = "/api/v1/dashboards/home"
DASHBOARD = "reports.dashboard.view"
TILE = "library.fake-tile"


class HomeTileTests(ReportingTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.enterContext(only_reports(fake_report()))
        self.enterContext(only_tiles(fake_tile()))

    def sign_in(self, *keys: str, restricted: bool = False) -> None:
        user = UserFactory(tenant=self.tenant)
        grant(user, *keys, is_restricted_principal=restricted)
        authenticate(self.client, user)

    def listed(self) -> list[str]:
        response = self.client.get(HOME)
        self.assertEqual(response.status_code, 200, response.content)
        return [tile["key"] for tile in response.json()["data"]]

    def value(self, key: str = TILE):
        return self.client.get(f"{HOME}/tiles/{key}")

    def assert_forbidden(self, response, code: str) -> None:
        self.assertEqual(response.status_code, 403, response.content)
        self.assertEqual(response.json()["error"]["code"], code)

    def test_tile_shown_with_the_dashboard_key_and_the_reports_own(self) -> None:
        self.sign_in(DASHBOARD, RUN, VIEW_KEY)

        self.assertEqual(self.listed(), [TILE])
        response = self.value()

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            response.json()["data"],
            {
                "key": TILE,
                "as_of": self.tenant.local_date().isoformat(),
                "figures": [{"key": "overdue_loans", "kind": "integer", "value": "3"}],
            },
        )

    def test_tile_hidden_without_source_key(self) -> None:
        self.sign_in(DASHBOARD, RUN, "library.book.view")

        self.assertEqual(self.listed(), [])
        self.assert_forbidden(self.value(), "permission_denied")

    def test_tile_hidden_from_someone_who_may_not_run_its_report(self) -> None:
        self.sign_in(DASHBOARD, VIEW_KEY)

        self.assertEqual(self.listed(), [])
        self.assert_forbidden(self.value(), "permission_denied")

    def test_tile_needs_every_other_key_its_report_needs(self) -> None:
        self.enterContext(only_reports(fake_report(also_keys=(ALSO_KEY,))))
        self.sign_in(DASHBOARD, RUN, VIEW_KEY)
        self.assertEqual(self.listed(), [])
        self.assert_forbidden(self.value(), "permission_denied")

        self.sign_in(DASHBOARD, RUN, VIEW_KEY, ALSO_KEY)
        self.assertEqual(self.listed(), [TILE])
        self.assertEqual(self.value().status_code, 200)

    def test_the_reports_keys_alone_open_neither_route(self) -> None:
        self.sign_in(RUN, VIEW_KEY)

        self.assert_forbidden(self.client.get(HOME), "permission_denied")
        self.assert_forbidden(self.value(), "permission_denied")

    def test_tile_hidden_when_module_off(self) -> None:
        self.sign_in(DASHBOARD, RUN, VIEW_KEY)
        self.assertEqual(self.listed(), [TILE])

        disable_feature(self.tenant, SOURCE_FEATURE)
        self.assertEqual(self.listed(), [])
        self.assert_forbidden(self.value(), "module_disabled")

        enable_feature(self.tenant, SOURCE_FEATURE)
        disable_feature(self.tenant, "module.reports")
        self.assert_forbidden(self.client.get(HOME), "module_disabled")

    def test_student_or_guardian_is_refused(self) -> None:
        self.sign_in(DASHBOARD, RUN, VIEW_KEY, restricted=True)

        self.assertEqual(self.client.get(HOME).status_code, 403)
        self.assertEqual(self.value().status_code, 403)

    def test_unknown_tile_is_404(self) -> None:
        self.sign_in(DASHBOARD, RUN, VIEW_KEY)

        self.assertEqual(self.value("library.nothing").status_code, 404)

    def test_figures_are_decimal_text_or_null(self) -> None:
        figures = (Column("total", "money"), Column("absence_rate", "percent"))
        found = {"total": Decimal("1200.50"), "absence_rate": None}
        self.enterContext(only_tiles(fake_tile(figures=figures, value=lambda context: found)))
        self.sign_in(DASHBOARD, RUN, VIEW_KEY)

        self.assertEqual(
            self.value().json()["data"]["figures"],
            [
                {"key": "total", "kind": "money", "value": "1200.50"},
                {"key": "absence_rate", "kind": "percent", "value": None},
            ],
        )


class RoleOrderTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.user = UserFactory(tenant=TenantFactory())

    def order(self) -> list[str]:
        return [tile.key for tile in in_role_order(tiles.all(), self.user)]

    def test_the_roles_own_tiles_come_first(self) -> None:
        grant_default_role(self.user, "librarian")

        order = self.order()

        self.assertEqual(order[0], "library.overdue")
        rest = [tile.key for tile in tiles.all() if tile.key != "library.overdue"]
        self.assertEqual(order[1:], rest)

    def test_two_roles_get_one_list_without_repeats(self) -> None:
        for slug in ("teacher", "class_teacher", "accountant"):
            grant_default_role(self.user, slug)

        order = self.order()

        self.assertEqual(
            order[:4],
            [
                "fees.collected-this-month",
                "fees.outstanding",
                "attendance.today",
                "library.overdue",
            ],
        )
        self.assertCountEqual(order, tiles.keys())

    def test_a_role_outside_the_table_still_gets_every_tile(self) -> None:
        grant(self.user, DASHBOARD)

        self.assertEqual(self.order(), tiles.keys())

    def test_the_table_names_real_roles_and_tiles(self) -> None:
        self.assertLessEqual(set(ROLE_TILES), set(ALL_STAFF))
        for role, keys in ROLE_TILES.items():
            with self.subTest(role):
                self.assertLessEqual(set(keys), set(tiles.keys()))
