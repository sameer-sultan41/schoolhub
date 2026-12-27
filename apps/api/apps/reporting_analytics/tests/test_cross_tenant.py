"""Another school's data is never offered, accepted or returned by a report (invariant 2)."""

from __future__ import annotations

import json

from django.utils import timezone

from apps.fees_finance.tests.factories import enable_feature, jwt_only_client
from apps.reporting_analytics.features import REPORT_QUESTION_FEATURE
from apps.reporting_analytics.models import (
    ReportDelivery,
    ReportSchedule,
    ReportScheduleRun,
    SavedReport,
)
from apps.reporting_analytics.permissions import QUERY_KEY
from apps.reporting_analytics.tests.base import (
    BASE,
    DELIVERIES,
    RUN,
    SAVED,
    SAVED_KEYS,
    SCHEDULE_KEYS,
    SCHEDULES,
    ReportingTestCase,
)
from apps.school_organization.models import Campus
from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    grant,
)
from core.ai.providers.fake import fake_provider, ok_result
from core.api.tests.rollback import rollback_as_in_production
from core.jobs.models import BackgroundJob
from core.reports.tests.support import (
    SOURCE_EXPORT_KEY,
    SOURCE_FEATURE,
    VIEW_KEY,
    fake_tile,
    only_tiles,
)
from core.reports.tiles import TileContext, TileValue
from core.reports.types import FilterSpec, ReportContext, ReportRows
from core.tenancy.context import tenant_context

HOME = "/api/v1/dashboards/home"
DASHBOARD = "reports.dashboard.view"
EXPORTER_KEYS = (RUN, VIEW_KEY, "reports.report.export", SOURCE_EXPORT_KEY)


def _campus_rows(context: ReportContext) -> ReportRows:
    rows = Campus.objects.alive()
    if context.filters["campus"]:
        rows = rows.filter(pk=context.filters["campus"])
    return ReportRows(rows=list(rows.values("name")))


def _campus_count(context: TileContext) -> TileValue:
    return {"overdue_loans": Campus.objects.alive().count()}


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
        self.enterContext(only_tiles(fake_tile(report_key="library.fake", value=_campus_count)))

    def test_filter_options_and_rows_hold_only_own_school(self) -> None:
        offered = self.client.get(f"{BASE}/library.fake/filter-options?filter=campus")
        self.assertEqual(offered.json()["data"], [{"id": str(self.own.pk), "label": "Ours"}])
        self.assertEqual(self.run_report().json()["data"]["rows"], [{"name": "Ours"}])

    def test_a_tile_counts_only_own_school(self) -> None:
        grant(self.user, DASHBOARD)

        response = self.client.get(f"{HOME}/tiles/library.fake-tile")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"]["figures"][0]["value"], "1")

    def test_another_schools_id_is_refused(self) -> None:
        response = self.run_report(filters={"campus": str(self.foreign.pk)})

        self.assert_refused(response, "filters.campus")
        self.assertNotIn("Theirs", response.content.decode())

    def test_one_schools_module_opens_nothing_in_another(self) -> None:
        # The same keys, in a school where reporting is off.
        stranger = UserFactory(tenant=self.other)
        grant(stranger, *EXPORTER_KEYS, DASHBOARD, QUERY_KEY)
        rollback_as_in_production(self)  # `:query` is `non_atomic_requests`
        client = jwt_only_client(stranger)

        responses = {
            "list": client.get(BASE),
            "detail": client.get(f"{BASE}/library.fake"),
            "options": client.get(f"{BASE}/library.fake/filter-options?filter=campus"),
            "run": self.run_report(client),
            "export": client.post(f"{BASE}/library.fake:export", {"format": "csv"}, format="json"),
            "query": client.post(f"{BASE}:query", {"question": "campuses"}, format="json"),
            "home": client.get(HOME),
            "tile": client.get(f"{HOME}/tiles/library.fake-tile"),
        }
        for route, response in responses.items():
            with self.subTest(route):
                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_asking_neither_sends_nor_reads_another_school(self) -> None:
        enable_feature(self.tenant, REPORT_QUESTION_FEATURE)
        grant(self.user, QUERY_KEY)
        fake_provider.reset()
        self.addCleanup(fake_provider.reset)
        answer = {
            "report": "library.fake",
            "period": None,
            "compare": None,
            "complete": True,
            "alternatives": [],
            "confidence": 1,
        }
        filters = ({}, {"campus": str(self.foreign.pk)}, {"campus": "campus-2"})
        fake_provider.script(
            *(ok_result(json.dumps(answer | {"filters": chosen})) for chosen in filters)
        )

        own, by_id, by_key = (
            self.client.post(f"{BASE}:query", {"question": "campuses"}, format="json").json()
            for _ in filters
        )

        self.assertEqual(own["data"]["result"]["rows"], [{"name": "Ours"}])
        for refused in (by_id, by_key):
            self.assertIsNone(refused["data"]["result"])
            self.assertEqual(refused["data"]["resolved"]["filters"], {"campus": None})
        for call in fake_provider.calls:
            self.assertIn("Ours", call.user)
            self.assertNotIn("Theirs", call.user)

    def test_another_schools_id_is_refused_in_an_export(self) -> None:
        grant(self.user, *EXPORTER_KEYS)
        body = {"format": "csv", "filters": {"campus": str(self.foreign.pk)}}

        response = self.client.post(f"{BASE}/library.fake:export", body, format="json")

        self.assert_refused(response, "filters.campus")

    def test_an_export_of_another_school_is_404(self) -> None:
        # Only the school differs: the stranger is named as the one who asked, and may export.
        stranger = UserFactory(tenant=self.other)
        grant(stranger, *EXPORTER_KEYS)
        for feature in ("module.reports", SOURCE_FEATURE):
            enable_feature(self.other, feature)
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.create(
                tenant=self.tenant,
                job_type="reports.export",
                payload={"report": "library.fake"},
                created_by=stranger.pk,
            )

        response = jwt_only_client(stranger).post(f"/api/v1/report-exports/{job.pk}:download")

        self.assertEqual(response.status_code, 404, response.content)

    def test_saved_reports_schedules_and_deliveries_of_another_school_are_404(self) -> None:
        # Only the school differs: the stranger is named as the owner, and holds every key.
        stranger = UserFactory(tenant=self.other)
        grant(
            stranger,
            *EXPORTER_KEYS,
            *SAVED_KEYS,
            *SCHEDULE_KEYS,
            "reports.report-schedule.oversee",
        )
        for feature in ("module.reports", SOURCE_FEATURE):
            enable_feature(self.other, feature)
        with tenant_context(self.tenant.id):
            report = SavedReport.objects.create(
                tenant=self.tenant,
                name="Theirs",
                report_key="library.fake",
                visibility="tenant",
                created_by=stranger.pk,
            )
            schedule = ReportSchedule.objects.create(
                tenant=self.tenant,
                saved_report=report,
                frequency="daily",
                run_at={"time": "07:00"},
                recipients={"user_ids": [], "role_ids": []},
                timezone="UTC",
                created_by=stranger.pk,
            )
            # Named as the recipient too.
            delivery = ReportDelivery.objects.create(
                tenant=self.tenant,
                run=ReportScheduleRun.objects.create(
                    tenant=self.tenant,
                    schedule=schedule,
                    scheduled_for=timezone.now(),
                    local_date=timezone.now().date(),
                ),
                user=stranger,
                report_key="library.fake",
                config={"filters": {}, "period": None, "format": "csv"},
            )
        client = jwt_only_client(stranger)
        saved, scheduled = f"{SAVED}/{report.pk}", f"{SCHEDULES}/{schedule.pk}"
        delivered = f"{DELIVERIES}/{delivery.pk}"

        for method, path in (
            ("get", saved),
            ("patch", saved),
            ("delete", saved),
            ("post", f"{saved}:run"),
            ("post", f"{saved}:copy"),
            ("get", scheduled),
            ("patch", scheduled),
            ("delete", scheduled),
            ("post", f"{scheduled}:pause"),
            ("post", f"{scheduled}:resume"),
            ("get", f"{scheduled}/runs"),
            ("get", delivered),
            ("post", f"{delivered}:download"),
        ):
            with self.subTest(f"{method} {path}"):
                response = getattr(client, method)(path)
                self.assertEqual(response.status_code, 404, response.content)
        for path in (SAVED, SCHEDULES):
            self.assertEqual(client.get(path).json()["data"], [])

        body = {
            "saved_report_id": str(report.pk),
            "frequency": "daily",
            "run_at": {"time": "07:00"},
            "format": "csv",
            "recipients": {"user_ids": [str(stranger.pk)]},
        }
        self.assert_refused(client.post(SCHEDULES, body, format="json"), "saved_report_id")
