"""`GET /transport-reports/{kind}` and its export (transport.md §13)."""

from __future__ import annotations

import datetime
from decimal import Decimal
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.transport.models import AssignmentStatus, MaintenanceStatus, Route, Vehicle
from apps.transport.reports import builders
from apps.transport.tasks import export_transport_report_task
from apps.transport.tests.assignment_base import DAY, AssignmentTestCase
from apps.transport.tests.factories import (
    CampusFactory,
    FileFactory,
    VehicleMaintenanceFactory,
    grant,
)
from core.audit.models import AuditLog
from core.exports import tabular
from core.exports.scope import MISSING_SCOPE_PERMISSION
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.services import create_job
from core.jobs.tests.base import assert_sent_on_commit
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VIEW = "transport.report.view"
EXPORT = "transport.report.export"
REPORTS = "/api/v1/transport-reports"
MARCH = {"start_date": "2026-03-01", "end_date": "2026-03-31"}


def march(day: int) -> datetime.date:
    return datetime.date(2026, 3, day)


class ReportTestCase(AssignmentTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, EXPORT)

    def rows(self, kind: str, **params) -> list[dict]:
        response = self.client.get(f"{REPORTS}/{kind}", params)
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["meta"]["row_count"], len(body["data"]))
        return body["data"]

    def other_campus(self):
        with tenant_context(self.tenant.id):
            return CampusFactory(tenant=self.tenant)

    def export(self, kind: str, **body) -> list[dict]:
        """Queue the export, run its job, and return the rows the file was made from."""
        response = self.client.post(f"{REPORTS}/{kind}:export", body, format="json")
        self.assertEqual(response.status_code, 202, response.content)
        written: list[dict] = []
        real = tabular.render

        def capture(rows, **options):
            written.extend(rows)
            return real(rows, **options)

        job_id = response.json()["data"]["job_id"]
        with mock.patch.object(tabular, "render", side_effect=capture):
            self.run_job(job_id)
        job = self.job(job_id)
        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        self.assertEqual(job.result["rows"], len(written))
        return written

    def run_job(self, job_id) -> None:
        export_transport_report_task(
            tenant_id=str(self.tenant.pk), job_id=str(job_id), actor_id=str(self.user.pk)
        )

    def job(self, job_id) -> BackgroundJob:
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.get(pk=job_id)


class FleetAndUseTests(ReportTestCase):
    def test_fleet_register_lists_expiries_and_filters(self) -> None:
        self.vehicle(registration_no="AAA 1", insurance_expiry=march(1), campus=self.campus)
        self.vehicle(registration_no="BBB 2", status="retired")

        rows = self.rows("fleet-register")

        self.assertEqual(
            [(row["registration_no"], row["insurance_expiry"], row["status"]) for row in rows],
            [("AAA 1", "2026-03-01", "active"), ("BBB 2", None, "retired")],
        )
        self.assertEqual(rows[0]["campus_name"], self.campus.name)
        self.assertEqual(self.rows("fleet-register", status="retired"), rows[1:])
        self.assertEqual(self.rows("fleet-register", campus=str(self.campus.pk)), rows[:1])

    def test_route_utilization_counts_the_seats_taken_that_day(self) -> None:
        self.full_line(capacity=4)
        self.ride()
        self.ride(status=AssignmentStatus.PENDING)
        self.ride(start_date=self.today + DAY)
        no_bus = self.route()

        rows = {row["route_id"]: row for row in self.rows("route-utilization")}

        line = rows[str(self.line.pk)]
        self.assertEqual(
            (line["seats"], line["seats_taken"], line["seats_free"], line["utilization_percent"]),
            (4, 2, 2, "50.0"),
        )
        empty = rows[str(no_bus.pk)]
        self.assertEqual((empty["seats"], empty["utilization_percent"]), (None, None))
        tomorrow = (self.today + DAY).isoformat()
        (later,) = [
            row
            for row in self.rows("route-utilization", on=tomorrow)
            if row["route_id"] == str(self.line.pk)
        ]
        self.assertEqual(later["seats_taken"], 3)

    def test_the_number_of_queries_does_not_grow_with_the_rows(self) -> None:
        with tenant_context(self.tenant.id):
            Route.objects.filter(pk=self.line.pk).update(campus=self.campus)
        for kind in ("fleet-register", "route-utilization", "maintenance-cost"):
            with self.subTest(kind=kind):
                self.busy_vehicle()
                self.rows(kind, **MARCH)
                with CaptureQueriesContext(connection) as before:
                    self.rows(kind, **MARCH)
                for _ in range(3):
                    self.route(campus=self.other_campus(), vehicle=self.busy_vehicle())

                with self.assertNumQueries(len(before)):
                    self.rows(kind, **MARCH)

    def busy_vehicle(self) -> Vehicle:
        vehicle = self.vehicle(campus=self.other_campus())
        with tenant_context(self.tenant.id):
            VehicleMaintenanceFactory(
                tenant=self.tenant,
                vehicle=vehicle,
                status=MaintenanceStatus.COMPLETED,
                performed_on=march(5),
            )
        return vehicle


class MaintenanceCostTests(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.bus = self.vehicle(registration_no="AAA 1")

    def work(self, day: int, *, vehicle: Vehicle | None = None, **fields) -> None:
        with tenant_context(self.tenant.id):
            VehicleMaintenanceFactory(
                **{
                    "tenant": self.tenant,
                    "vehicle": vehicle or self.bus,
                    "status": MaintenanceStatus.COMPLETED,
                    "performed_on": march(day),
                    **fields,
                }
            )

    def row(self, **params) -> dict:
        (row,) = self.rows("maintenance-cost", **{**MARCH, **params})
        return row

    def test_costs_and_distance_add_up_over_the_period(self) -> None:
        self.work(5, cost=Decimal("1000.00"), tax_amount=Decimal("160.00"), odometer_km=10_000)
        self.work(20, cost=Decimal("840.00"), odometer_km=11_000)
        with tenant_context(self.tenant.id):
            VehicleMaintenanceFactory(
                tenant=self.tenant,
                vehicle=self.bus,
                status=MaintenanceStatus.COMPLETED,
                performed_on=datetime.date(2026, 4, 1),
                cost=Decimal("999.00"),
                odometer_km=20_000,
            )

        row = self.row()

        self.assertEqual((row["jobs"], row["cost"], row["tax_amount"]), (2, "1840.00", "160.00"))
        self.assertEqual((row["total"], row["distance_km"]), ("2000.00", 1000))
        self.assertEqual(row["cost_per_km"], "2.00")

    def test_cost_per_km_blank_when_odometer_missing(self) -> None:
        self.work(5, cost=Decimal("1000.00"))
        self.work(20, cost=Decimal("840.00"), odometer_km=11_000)

        row = self.row()

        self.assertEqual((row["distance_km"], row["cost_per_km"]), (None, None))
        self.assertEqual(row["total"], "1840.00")

    def test_downtime_counts_each_day_once_inside_the_period(self) -> None:
        self.work(3, down_from=datetime.date(2026, 2, 26), down_until=march(3))
        self.work(6, down_from=march(2), down_until=march(6))
        self.work(31, status=MaintenanceStatus.IN_PROGRESS, performed_on=None, down_from=march(30))

        # 1 to 6 March, then the 30th and 31st of work still in progress.
        self.assertEqual(self.row()["downtime_days"], 8)

    def test_the_period_is_required_and_limited(self) -> None:
        for params, field in (
            ({}, "start_date"),
            ({"start_date": "2026-03-01", "end_date": "2026-02-01"}, "end_date"),
            ({"start_date": "2025-01-01", "end_date": "2026-03-01"}, "end_date"),
        ):
            with self.subTest(params=params):
                response = self.client.get(f"{REPORTS}/maintenance-cost", params)
                self.assertEqual(response.status_code, 400)
                self.assertIn(field, self.field_errors(response))


class ReportAccessTests(ReportTestCase):
    def test_reading_and_exporting_need_their_own_keys(self) -> None:
        self.sign_in(VIEW)
        self.assertEqual(self.client.get(f"{REPORTS}/fleet-register").status_code, 200)
        self.assertEqual(self.client.post(f"{REPORTS}/fleet-register:export").status_code, 403)

        self.sign_in(EXPORT)
        self.assertEqual(self.client.get(f"{REPORTS}/fleet-register").status_code, 403)

    def test_an_unknown_kind_is_404(self) -> None:
        self.assertEqual(self.client.get(f"{REPORTS}/fuel").status_code, 404)
        self.assertEqual(self.client.post(f"{REPORTS}/fuel:export").status_code, 404)

    def test_a_campus_reader_sees_their_campus_and_shared_rows(self) -> None:
        self.vehicle(registration_no="AAA 1", campus=self.campus)
        self.vehicle(registration_no="BBB 2")
        self.vehicle(registration_no="CCC 3", campus=self.other_campus())
        self.sign_in(VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        seen = [row["registration_no"] for row in self.rows("fleet-register")]

        self.assertEqual(seen, ["AAA 1", "BBB 2"])

    def test_export_uses_requesters_scope(self) -> None:
        elsewhere = self.other_campus()
        self.vehicle(registration_no="AAA 1", campus=self.campus)
        self.vehicle(registration_no="CCC 3", campus=elsewhere)
        self.user = self.sign_in(EXPORT, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        # Another role covering the school must not widen the export key.
        grant(self.user, VIEW)

        self.assertEqual(
            [row["registration_no"] for row in self.export("fleet-register", format="xlsx")],
            ["AAA 1"],
        )
        self.assertEqual(self.export("fleet-register", campus=str(elsewhere.pk)), [])

    def test_a_long_report_becomes_a_job_under_the_view_key(self) -> None:
        self.vehicle()

        with mock.patch.object(builders, "SYNCHRONOUS_ROW_LIMIT", 0):
            response = self.client.get(f"{REPORTS}/fleet-register")

        self.assertEqual(response.status_code, 202)
        payload = self.job(response.json()["data"]["job_id"]).payload
        self.assertEqual((payload["scope_permission"], payload["format"]), ([VIEW], "csv"))

    def test_the_export_is_sent_only_after_its_job_commits(self) -> None:
        assert_sent_on_commit(
            self,
            export_transport_report_task,
            lambda: self.client.post(f"{REPORTS}/fleet-register:export", {}, format="json"),
            tenant_id=self.tenant.pk,
            actor_id=self.user.pk,
        )

    def exported(self, **body) -> BackgroundJob:
        response = self.client.post(f"{REPORTS}/fleet-register:export", body, format="json")
        self.assertEqual(response.status_code, 202, response.content)
        job_id = response.json()["data"]["job_id"]
        self.run_job(job_id)
        return self.job(job_id)

    def download(self, job: BackgroundJob):
        return self.client.post(f"{REPORTS}/exports/{job.pk}:download")

    def test_the_general_file_routes_never_serve_an_export(self) -> None:
        file_id = self.exported().result["result_file_id"]
        with tenant_context(self.tenant.id):
            other_file = FileFactory(tenant=self.tenant)
        driver_keys = ("platform.file.view", "transport.route.view", "transport.trip-alert.create")

        # A teacher holds the file key alone; a driver holds the crew's keys as well.
        for keys in (driver_keys[:1], driver_keys):
            with self.subTest(keys=keys):
                self.sign_in(*keys)
                listed = {row["id"] for row in self.client.get("/api/v1/files").json()["data"]}
                self.assertIn(str(other_file.pk), listed)
                self.assertNotIn(file_id, listed)
                for response in (
                    self.client.get(f"/api/v1/files/{file_id}"),
                    self.client.post(f"/api/v1/files/{file_id}:download"),
                ):
                    self.assertEqual(response.status_code, 404)

    def test_the_requester_downloads_their_export_and_it_is_audited(self) -> None:
        job = self.exported()

        response = self.download(job)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.json()["data"]["download_url"])
        self.assertEqual(response["Cache-Control"], "no-store")
        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(action="export_download", resource_id=job.pk)
        self.assertEqual(entry.after, {"file_id": job.result["result_file_id"]})

    def test_another_managers_export_is_404(self) -> None:
        self.user = self.sign_in(VIEW, EXPORT, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        job = self.exported()
        self.sign_in(VIEW, EXPORT)

        self.assertEqual(self.download(job).status_code, 404)

    def test_a_download_needs_the_view_key_and_a_finished_job(self) -> None:
        user = self.sign_in(EXPORT)
        self.user = user
        job = self.exported()
        self.assertEqual(self.download(job).status_code, 403)

        grant(user, VIEW)
        self.assertEqual(self.download(job).status_code, 200)
        self.assertEqual(self.download(self.queued()).status_code, 409)

    def queued(self, **payload) -> BackgroundJob:
        with tenant_context(self.tenant.id):
            return create_job(
                tenant_id=self.tenant.pk,
                job_type="transport.report-export",
                payload={
                    "kind": "fleet-register",
                    "filters": {},
                    "format": "csv",
                    "requested_by": str(self.user.pk),
                    **payload,
                },
                actor_id=self.user.pk,
            )

    def test_a_job_without_its_scope_key_fails(self) -> None:
        job = self.queued()

        self.run_job(job.pk)

        self.assertEqual(self.job(job.pk).error, MISSING_SCOPE_PERMISSION)

    def test_a_failed_job_never_shows_the_raw_error(self) -> None:
        job = self.queued(scope_permission=[EXPORT])

        with (
            mock.patch.object(builders, "build_rows", side_effect=RuntimeError("secret table")),
            self.assertLogs("apps.transport.tasks", level="ERROR"),
        ):
            self.run_job(job.pk)

        failed = self.job(job.pk)
        self.assertEqual(failed.status, JobStatus.FAILED)
        self.assertNotIn("secret", failed.error)
