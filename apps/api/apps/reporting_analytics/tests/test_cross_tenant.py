"""Another school's data is never offered, accepted or returned by a report (invariant 2)."""

from __future__ import annotations

from apps.fees_finance.tests.factories import jwt_only_client
from apps.reporting_analytics.tests.base import BASE, RUN, ReportingTestCase
from apps.school_organization.models import Campus
from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    grant,
)
from core.reports.tests.support import VIEW_KEY
from core.reports.types import FilterSpec, ReportContext, ReportRows
from core.tenancy.context import tenant_context


def _campus_rows(context: ReportContext) -> ReportRows:
    rows = Campus.objects.alive()
    if context.filters["campus"]:
        rows = rows.filter(pk=context.filters["campus"])
    return ReportRows(rows=list(rows.values("name")))


class CrossTenantReportTests(ReportingTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.own = CampusFactory(tenant=self.tenant, name="Ours")
        self.other = TenantFactory()
        with tenant_context(self.other.id):
            self.foreign = CampusFactory(tenant=self.other, name="Theirs")
        self.register(
            filters=(FilterSpec("campus", "reference", options="campus"),), build=_campus_rows
        )

    def test_filter_options_and_rows_hold_only_own_school(self) -> None:
        offered = self.client.get(f"{BASE}/library.fake/filter-options?filter=campus")
        self.assertEqual(offered.json()["data"], [{"id": str(self.own.pk), "label": "Ours"}])
        self.assertEqual(self.run_report().json()["data"]["rows"], [{"name": "Ours"}])

    def test_another_schools_id_is_refused(self) -> None:
        response = self.run_report(filters={"campus": str(self.foreign.pk)})

        self.assert_refused(response, "filters.campus")
        self.assertNotIn("Theirs", response.content.decode())

    def test_one_schools_module_opens_nothing_in_another(self) -> None:
        # The same keys, in a school where reporting is off.
        stranger = UserFactory(tenant=self.other)
        grant(stranger, RUN, VIEW_KEY)
        client = jwt_only_client(stranger)

        responses = {
            "list": client.get(BASE),
            "detail": client.get(f"{BASE}/library.fake"),
            "options": client.get(f"{BASE}/library.fake/filter-options?filter=campus"),
            "run": self.run_report(client),
        }
        for route, response in responses.items():
            with self.subTest(route):
                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.json()["error"]["code"], "module_disabled")
