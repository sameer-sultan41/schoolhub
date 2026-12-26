"""Whose rows a report holds: the caller's campuses, and never another school's."""

from __future__ import annotations

import uuid

from apps.inventory_assets.models import AssetStatus
from apps.inventory_assets.reports.services import ASSET_REGISTER
from apps.inventory_assets.reports.tests.base import KINDS, VIEW, ReportTestCase, fill_campus
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    UserFactory,
    asset,
    asset_category,
    assignment,
    authenticate,
    campus,
    grant,
    staff_member,
)
from core.rbac.models import RecordScope


class ReportScopeTests(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.south = campus(self.tenant)
        fill_campus(self.tenant, self.campus, "North")
        fill_campus(self.tenant, self.south, "South")

    def test_reports_respect_campus_scope(self) -> None:
        keeper = UserFactory(tenant=self.tenant)
        grant(keeper, VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        for kind in KINDS:
            with self.subTest(kind=kind):
                authenticate(self.client, self.user)
                self.assertEqual(self.labels(kind), ["North", "South"])
                authenticate(self.client, keeper)
                self.assertEqual(self.labels(kind), ["North"])
                # A campus out of scope answers as an id that does not exist.
                self.assertEqual(self.labels(kind, campus_id=self.south.pk), [])
                self.assertEqual(self.labels(kind, campus_id=uuid.uuid4()), [])

    def test_every_report_filters_by_campus(self) -> None:
        for kind in KINDS:
            with self.subTest(kind=kind):
                self.assertEqual(self.labels(kind, campus_id=self.south.pk), ["South"])


class ReportTenantTests(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.other = TenantFactory()
        self.their_campus = campus(self.other)

    def test_another_schools_rows_are_absent(self) -> None:
        fill_campus(self.tenant, self.campus, "Ours")
        fill_campus(self.other, self.their_campus, "Theirs")

        for kind in KINDS:
            with self.subTest(kind=kind):
                self.assertEqual(self.labels(kind), ["Ours"])
                self.assertEqual(self.labels(kind, campus_id=self.their_campus.pk), [])

    def test_another_schools_ids_filter_as_unknown_ones(self) -> None:
        asset(self.tenant, asset_tag="Ours")
        category = asset_category(self.other)
        holder = staff_member(self.other, campus=self.their_campus)
        theirs = asset(
            self.other,
            campus=self.their_campus,
            asset_category=category,
            status=AssetStatus.ASSIGNED,
        )
        assignment(self.other, asset=theirs, staff=holder)

        self.assertEqual(self.labels(ASSET_REGISTER), ["Ours"])
        for name, value in {
            "asset_category_id": category.pk,
            "holder_staff_id": holder.pk,
        }.items():
            for asked in (value, uuid.uuid4()):
                with self.subTest(filter=name, asked=asked):
                    self.assertEqual(self.labels(ASSET_REGISTER, **{name: asked}), [])
