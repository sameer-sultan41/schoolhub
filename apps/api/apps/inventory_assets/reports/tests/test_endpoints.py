"""The report routes: keys, module, parameters, the inline row limit and query counts."""

from __future__ import annotations

import uuid
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.inventory_assets.models import AssetStatus
from apps.inventory_assets.reports import services
from apps.inventory_assets.reports.tests.base import (
    EXPORT,
    KINDS,
    REPORTS_URL,
    ReportTestCase,
    fill_campus,
)
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset,
    asset_category,
    assignment,
    authenticate,
    campus,
    disable_feature,
    room,
    supplier,
)
from apps.school_organization.models import Campus
from apps.school_organization.tests.factories import grant_default_role

PERIOD_KINDS = (
    services.STOCK_CONSUMPTION,
    services.PROCUREMENT,
    services.PROCUREMENT_SPEND,
    services.AUDIT_VARIANCE,
    services.MAINTENANCE_COST,
)


class ReportEndpointTests(ReportTestCase):
    def request_export(self, kind: str, **body):
        return self.client.post(f"{REPORTS_URL}/{kind}:export", body, format="json")

    def test_reading_a_report_needs_the_view_key(self) -> None:
        exporter = UserFactory(tenant=self.tenant)
        self.allow(EXPORT, user=exporter)

        for kind in KINDS:
            with self.subTest(kind=kind):
                authenticate(self.client, self.user)
                self.assertEqual(self.get(kind).status_code, 200)
                authenticate(self.client, exporter)
                self.assertEqual(self.get(kind).status_code, 403)

    def test_the_default_roles_read_and_export(self) -> None:
        for slug, allowed in {
            "store_keeper": True,
            "school_admin": True,
            "it_admin": True,
            "school_owner": True,
            "teacher": False,
        }.items():
            with self.subTest(role=slug):
                user = UserFactory(tenant=self.tenant)
                grant_default_role(user, slug)
                authenticate(self.client, user)
                read = self.get(services.ASSET_REGISTER).status_code
                exported = self.request_export(services.ASSET_REGISTER).status_code
                self.assertEqual((read, exported), (200, 202) if allowed else (403, 403))

    def test_the_module_must_be_on(self) -> None:
        self.allow(EXPORT)
        requests = {
            "read": lambda: self.get(services.ASSET_REGISTER),
            "export": lambda: self.request_export(services.ASSET_REGISTER),
            "file": lambda: self.client.get(
                f"/api/v1/inventory/report-exports/{uuid.uuid4()}/file"
            ),
        }
        self.assertEqual(
            {name: send().status_code for name, send in requests.items()},
            {"read": 200, "export": 202, "file": 404},
        )

        disable_feature(self.tenant, "module.inventory")

        for name, send in requests.items():
            with self.subTest(request=name):
                response = send()
                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_a_period_must_not_end_before_it_starts(self) -> None:
        for kind in PERIOD_KINDS:
            with self.subTest(kind=kind):
                self.report(kind, date_from="2026-06-10", date_to="2026-06-10")
                response = self.get(kind, date_from="2026-06-11", date_to="2026-06-10")
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {"date_to"})

    def test_a_filter_the_report_does_not_take_is_refused(self) -> None:
        for kind, name, value in (
            (services.ASSET_REGISTER, "date_from", "2026-06-01"),
            (services.STOCK_VALUATION, "date_to", "2026-06-01"),
            (services.STOCK_CONSUMPTION, "as_of", "2026-06-01"),
            (services.PROCUREMENT, "status", "assigned"),
            (services.AUDIT_VARIANCE, "holder_staff_id", str(uuid.uuid4())),
        ):
            with self.subTest(kind=kind, filter=name):
                response = self.get(kind, **{name: value})
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {name})

    def test_a_future_as_of_is_refused(self) -> None:
        self.allow(EXPORT)

        self.assert_refused(self.get(services.STOCK_VALUATION, as_of="2099-01-01"), "as_of")
        self.assert_refused(
            self.request_export(services.STOCK_VALUATION, as_of="2099-01-01"), "as_of"
        )

    def test_a_report_over_the_row_limit_asks_for_an_export(self) -> None:
        asset(self.tenant)
        asset(self.tenant)

        with mock.patch.object(services, "INLINE_ROW_LIMIT", 2):
            self.assertEqual(self.get(services.ASSET_REGISTER).status_code, 200)
        with mock.patch.object(services, "INLINE_ROW_LIMIT", 1):
            response = self.get(services.ASSET_REGISTER)

        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(response.json()["error"]["meta"], {"row_limit": 1})


class ReportQueryCountTests(ReportTestCase):
    def fill(self, place: Campus, label: str) -> None:
        """One row for every report, and a second in the register for an asset held by a room."""
        fill_campus(self.tenant, place, label)
        held = asset(
            self.tenant,
            campus=place,
            asset_category=asset_category(self.tenant),
            supplier=supplier(self.tenant),
            status=AssetStatus.ASSIGNED,
        )
        assignment(self.tenant, asset=held, room=room(self.tenant, campus=place))

    def queries(self, kind: str, *, campuses: int) -> int:
        rows = campuses * 2 if kind == services.ASSET_REGISTER else campuses
        with CaptureQueriesContext(connection) as captured:
            body = self.report(kind)
        self.assertEqual(body["meta"]["row_count"], rows)
        return len(captured)

    def test_report_query_count_is_constant(self) -> None:
        self.fill(self.campus, "First")
        # The first request of a session also fills the permission and feature caches.
        self.report(services.ASSET_REGISTER)
        with_one = {kind: self.queries(kind, campuses=1) for kind in KINDS}

        for label in ("Second", "Third", "Fourth"):
            self.fill(campus(self.tenant), label)
        with_four = {kind: self.queries(kind, campuses=4) for kind in KINDS}

        self.assertEqual(with_four, with_one)
        # The relations a query per row would come from are there to be read.
        for row in self.report(services.ASSET_REGISTER)["data"]:
            for name in ("category", "campus", "holder", "supplier"):
                self.assertTrue(row[name], name)
