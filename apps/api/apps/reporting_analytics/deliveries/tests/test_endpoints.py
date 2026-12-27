"""The page a delivery notice opens: the recipient's own report, and its file."""

from __future__ import annotations

import datetime

from apps.reporting_analytics.models import ReportDelivery
from apps.reporting_analytics.schedules.tests.sending import (
    EXPORTER_KEYS,
    VIEWER_KEYS,
    SendingTestCase,
    at,
    named,
)
from apps.reporting_analytics.tasks import prune_report_files
from apps.reporting_analytics.tests.base import DELIVERIES, EXPORT
from apps.school_organization.models import Campus
from apps.school_organization.tests.factories import CampusFactory, grant
from core.audit.models import AuditLog
from core.files.models import File
from core.rbac.cache import evict_rbac_caches
from core.rbac.models import RecordScope
from core.reports.tests.support import SOURCE_EXPORT_KEY, VIEW_KEY
from core.reports.types import FilterSpec
from core.tenancy.context import tenant_context


class ReportDeliveryTests(SendingTestCase):
    def _sent(self, *recipients, **body) -> ReportDelivery:
        self.scheduled(*recipients, **body)
        self.sweep(at(10, 7))
        delivery = self.delivery(recipients[0] if recipients else None)
        self.assertEqual(delivery.status, "delivered")
        return delivery

    def _read(self, delivery: ReportDelivery, client=None):
        return (client or self.client).get(f"{DELIVERIES}/{delivery.pk}")

    def _download(self, delivery: ReportDelivery, client=None):
        return (client or self.client).post(f"{DELIVERIES}/{delivery.pk}:download")

    def test_the_recipient_reads_and_downloads_it(self) -> None:
        self.register(period="range", build=named("One"))
        report = self.save_report(name="Loans", config={"period": {"name": "yesterday"}})
        delivery = self._sent(report=report)

        shown = self._read(delivery).json()["data"]
        response = self._download(delivery)

        self.assertEqual(
            {name: shown[name] for name in ("report_key", "report_name", "local_date", "file")},
            {
                "report_key": "library.fake",
                "report_name": "Loans",
                "local_date": "2026-09-10",
                "file": "ready",
            },
        )
        self.assertEqual(
            shown["config"]["period"],
            {"name": "custom", "start_date": "2026-09-09", "end_date": "2026-09-09"},
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"]["download_url"], "https://files.test/report")
        self.assertEqual(response["Cache-Control"], "no-store")
        entry = AuditLog.objects.get(action="export_download", resource_id=delivery.pk)
        self.assertEqual((entry.after["report"], entry.after["rows"]), ("library.fake", 1))

    def test_nobody_else_can_open_it(self) -> None:
        # Not even the schedule's owner, who holds every key.
        recipient, client = self.staff(*EXPORTER_KEYS)
        delivery = self._sent(recipient)

        self.assertEqual(self._read(delivery, client).status_code, 200)
        self.assertEqual(self._read(delivery).status_code, 404)
        self.assertEqual(self._download(delivery).status_code, 404)

    def test_download_refused_after_recipient_loses_key(self) -> None:
        recipient, client = self.staff(*EXPORTER_KEYS)
        delivery = self._sent(recipient)
        self.assertEqual(self._download(delivery, client).status_code, 200)

        for lost in (EXPORT, SOURCE_EXPORT_KEY, VIEW_KEY):
            with self.subTest(lost):
                self.lose_all_keys(recipient)
                grant(recipient, *(key for key in EXPORTER_KEYS if key != lost))

                self.assertEqual(self._download(delivery, client).status_code, 403)
                shown = self._read(delivery, client).json()["data"]
                self.assertEqual(shown["file"], "access_changed")

    def _assert_file_closed(self, delivery: ReportDelivery, client) -> None:
        self.assertEqual(self._read(delivery, client).json()["data"]["file"], "access_changed")
        response = self._download(delivery, client)
        self.assertEqual(response.status_code, 403, response.content)
        self.assertEqual(response.json()["error"]["code"], "report_access_changed")

    def test_download_refused_after_a_scope_narrows(self) -> None:
        with tenant_context(self.tenant.id):
            north, south = (CampusFactory(tenant=self.tenant) for _ in range(2))
        recipient, client = self.staff(*EXPORTER_KEYS, scope=RecordScope.CAMPUS, scope_ref=north.pk)
        grant(recipient, *EXPORTER_KEYS, scope=RecordScope.CAMPUS, scope_ref=south.pk)
        delivery = self._sent(recipient)
        self.assertEqual(self._read(delivery, client).json()["data"]["file"], "ready")
        self.assertEqual(self._download(delivery, client).status_code, 200)

        recipient.user_roles.filter(scope_ref=north.pk).delete()
        evict_rbac_caches([recipient.pk])

        self._assert_file_closed(delivery, client)
        # The report itself stays open to them.
        shown = self._read(delivery, client).json()["data"]
        run = self.run_report(client, key=shown["report_key"], **shown["config"])
        self.assertEqual(run.status_code, 200, run.content)

    def test_download_refused_once_a_filter_is_out_of_reach(self) -> None:
        with tenant_context(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
        self.register(filters=(FilterSpec("campus", "reference", options="campus"),))
        report = self.save_report(config={"filters": {"campus": str(campus.pk)}})
        delivery = self._sent(report=report)
        self.assertEqual(self._download(delivery).status_code, 200)

        # The scopes stay as they were; only the filter's record is gone.
        with tenant_context(self.tenant.id):
            Campus.objects.filter(pk=campus.pk).update(deleted_at=campus.created_at)

        self._assert_file_closed(delivery, self.client)

    def test_recipient_without_export_key_sees_first_1000_rows(self) -> None:
        self.register(build=named(*(f"Row {number}" for number in range(1001))))
        viewer, client = self.staff(*VIEWER_KEYS)
        delivery = self._sent(viewer)

        shown = self._read(delivery, client).json()["data"]
        self.assertEqual(shown["file"], "none")
        self.assertEqual(self._download(delivery, client).status_code, 403)

        run = self.run_report(client, key=shown["report_key"], **shown["config"])
        self.assertEqual(run.status_code, 200, run.content)
        self.assertEqual(len(run.json()["data"]["rows"]), 1000)
        self.assertTrue(run.json()["data"]["truncated"])

    def test_one_sent_without_a_file_has_none_to_download(self) -> None:
        viewer, client = self.staff(*VIEWER_KEYS)
        delivery = self._sent(viewer)
        grant(viewer, *EXPORTER_KEYS)

        self.assertEqual(self._download(delivery, client).status_code, 409)

    def test_an_expired_file_says_so(self) -> None:
        delivery = self._sent()
        with tenant_context(self.tenant.id):
            File.objects.update(created_at=datetime.datetime(2026, 8, 1, tzinfo=datetime.UTC))
        with self.clock(at(10, 8)):
            prune_report_files()

        self.assertEqual(self._read(delivery).json()["data"]["file"], "expired")
        response = self._download(delivery)
        self.assertEqual(response.status_code, 404)
        self.assertIn("no longer available", response.json()["error"]["message"])
