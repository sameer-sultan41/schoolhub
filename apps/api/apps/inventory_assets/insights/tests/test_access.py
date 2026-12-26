"""Who gets an insight, and whose rows it holds."""

from __future__ import annotations

import uuid
from decimal import Decimal

from apps.inventory_assets.insights.tests.base import (
    FLAGS,
    MAINTENANCE,
    REORDER,
    VIEW,
    InsightTestCase,
)
from apps.inventory_assets.reports.tests.base import moved, utc
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    UserFactory,
    asset,
    authenticate,
    campus,
    disable_feature,
    enable_feature,
    finished_repair,
    grant,
    purchase_order,
)
from core.rbac.models import RecordScope
from core.rbac.registry import registry

LABEL_COLUMNS = {REORDER: "name", MAINTENANCE: "asset_tag"}


class InsightAccessTests(InsightTestCase):
    def fill(self, tenant, place, label: str) -> None:
        """One row for each insight, named ``label``."""
        item = self.stocked_item(100, tenant=tenant, campus=place, name=label)
        moved(item, "issue_out", 9, at=utc(5, 1))
        line = {"stock_item": item, "quantity": 2}
        purchase_order(tenant, campus=place, lines=[line], status="ordered")
        broken = asset(tenant, campus=place, asset_tag=label)
        for _ in range(3):
            finished_repair(tenant, asset=broken, finished_at=utc(6, 1), cost=Decimal("5.00"))

    def labels(self, kind: str, **params) -> list[str]:
        return sorted(row[LABEL_COLUMNS[kind]] for row in self.rows(kind, **params))

    def assert_refused(self, kind: str, code: str) -> None:
        response = self.get(kind)
        self.assertEqual(response.status_code, 403, response.content)
        self.assertEqual(response.json()["error"]["code"], code)

    def test_insights_are_refused_when_the_flag_is_off(self) -> None:
        for kind, other in ((REORDER, MAINTENANCE), (MAINTENANCE, REORDER)):
            with self.subTest(kind=kind):
                self.rows(kind)
                disable_feature(self.tenant, FLAGS[kind])
                self.assert_refused(kind, "module_disabled")
                # Each insight has its own flag.
                self.rows(other)
                enable_feature(self.tenant, FLAGS[kind])

    def test_insights_are_refused_when_the_ai_gateway_is_off(self) -> None:
        for kind in FLAGS:
            self.rows(kind)
        disable_feature(self.tenant, "ai.gateway")

        for kind in FLAGS:
            with self.subTest(kind=kind):
                self.assert_refused(kind, "module_disabled")

    def test_insights_are_off_until_a_school_turns_them_on(self) -> None:
        fresh = TenantFactory()
        user = UserFactory(tenant=fresh)
        enable_feature(fresh, "module.inventory")
        self.allow(VIEW, user=user)
        authenticate(self.client, user)

        for kind in FLAGS:
            with self.subTest(kind=kind):
                self.assert_refused(kind, "module_disabled")

    def test_insights_need_their_own_key(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        keys = {spec.key for spec in registry.for_module("inventory")} - {VIEW}
        self.allow(*keys, user=reader)
        authenticate(self.client, reader)
        for kind in FLAGS:
            with self.subTest(kind=kind):
                self.assert_refused(kind, "permission_denied")

        self.allow(VIEW, user=reader)

        for kind in FLAGS:
            with self.subTest(kind=kind):
                self.rows(kind)

    def test_insights_respect_campus_scope(self) -> None:
        south = campus(self.tenant)
        self.fill(self.tenant, self.campus, "North")
        self.fill(self.tenant, south, "South")
        keeper = UserFactory(tenant=self.tenant)
        grant(keeper, VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        for kind in FLAGS:
            with self.subTest(kind=kind):
                authenticate(self.client, self.user)
                self.assertEqual(self.labels(kind), ["North", "South"])
                self.assertEqual(self.labels(kind, campus_id=south.pk), ["South"])
                authenticate(self.client, keeper)
                self.assertEqual(self.labels(kind), ["North"])
                # A campus out of scope answers as an id that does not exist.
                self.assertEqual(self.labels(kind, campus_id=south.pk), [])
                self.assertEqual(self.labels(kind, campus_id=uuid.uuid4()), [])

    def test_another_schools_rows_are_absent(self) -> None:
        other = TenantFactory()
        their_campus = campus(other)
        self.fill(self.tenant, self.campus, "Ours")
        self.fill(other, their_campus, "Theirs")

        for kind in FLAGS:
            with self.subTest(kind=kind):
                self.assertEqual(self.labels(kind), ["Ours"])
                self.assertEqual(self.labels(kind, campus_id=their_campus.pk), [])
