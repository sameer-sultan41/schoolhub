"""`POST /library-reports/{kind}:export` and the job behind it."""

from __future__ import annotations

import csv
import datetime
import io
import uuid

import openpyxl
from rest_framework.test import APIClient

from apps.library import tasks
from apps.library.exports.jobs import FINE_REPORT_EXPORT_JOB, REPORT_EXPORT_JOB
from apps.library.reports.filters import ReportFilters
from apps.library.reports.tests.base import (
    APRIL,
    EXPORT_KEYS,
    FINE_EXPORT,
    FINE_VIEW,
    KINDS,
    VIEW_KEYS,
    ReportTestCase,
    april,
)
from apps.library.tests.factories import (
    UserFactory,
    authenticate,
    grant,
    make_campus,
    make_category,
    make_copy,
    make_fine,
    make_title,
)
from core.api.pagination import PageNumberPagination
from core.audit.models import AuditLog
from core.exports.scope import MISSING_SCOPE_PERMISSION, SCOPE_PERMISSION
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.services import create_job
from core.jobs.tests.base import assert_sent_on_commit
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class ReportExportTestCase(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.storage = self.capture_storage()

    def finished(self, kind: str, client: APIClient | None = None, **body) -> BackgroundJob:
        return self.finished_job(lambda: self.export(kind, client=client, **body))

    def exported(self, kind: str, **body) -> bytes:
        job = self.finished(kind, **body)
        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        return self.storage.put.call_args.kwargs["data"]

    def exported_rows(self, kind: str, **body) -> list[dict[str, str]]:
        return list(csv.DictReader(io.StringIO(self.exported(kind, **body).decode())))


class ReportExportRowTests(ReportExportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.here, self.there = make_campus(self.tenant), make_campus(self.tenant)
        self.category = make_category(self.tenant)
        for campus, category in ((self.here, self.category), (self.there, None)):
            title = make_title(self.tenant, book_category=category)
            member = self.member_in(self.make_class(), campus=campus)
            self.returned_loan(member, make_copy(title, campus=campus))
            make_fine(self.overdue_loan(title, days_late=9, member=member, campus=campus))
            self.closed_audit(campus=campus, book_category=category)

    def add_rows(self, count: int) -> None:
        """That many more rows in every report, all of `self.category`; at most 27."""
        member = self.member_in(self.make_class())
        for number in range(count):
            # A month each, from January 2024, because circulation has a row per month.
            issued_on = datetime.date(2024 + number // 12, number % 12 + 1, 10)
            closed_at = datetime.datetime.combine(issued_on, datetime.time(9), tzinfo=datetime.UTC)
            title = make_title(self.tenant, book_category=self.category)
            self.returned_loan(member, make_copy(title), issued_on=issued_on, returned_on=issued_on)
            self.overdue_loan(title, days_late=number + 1, member=member)
            self.closed_audit(book_category=self.category, closed_at=closed_at)

    def test_file_holds_the_rows_the_report_shows(self) -> None:
        self.allow(*VIEW_KEYS, *EXPORT_KEYS)
        page_size = PageNumberPagination.page_size
        self.add_rows(page_size)
        period = {"start_date": "2024-01-01", "end_date": "2026-04-30"}
        cases = (
            ("circulation", period),
            ("overdue", {}),
            ("utilization", {**period, "view": "least_issued"}),
            ("stock-audit", period),
        )
        by_category = {"category_id": str(self.category.pk)}
        for kind, filters in cases:
            for narrowed, expected in (({}, page_size + 2), (by_category, page_size + 1)):
                with self.subTest(kind=kind, narrowed=narrowed):
                    query = {**filters, **narrowed}
                    shown = [
                        {name: "" if value is None else str(value) for name, value in row.items()}
                        for row in self.report(kind, page_size=100, **query)["rows"]
                    ]

                    self.assertEqual(len(shown), expected)
                    self.assertEqual(self.exported_rows(kind, **query), shown)

    def test_both_the_view_and_the_export_key_narrow_the_file(self) -> None:
        for narrow, wide in ((VIEW_KEYS, EXPORT_KEYS), (EXPORT_KEYS, VIEW_KEYS)):
            client = self.client_with(narrow=narrow, wide=wide)
            for kind in KINDS:
                with self.subTest(narrow=narrow, kind=kind):
                    filters = {} if kind == "overdue" else APRIL
                    job = self.finished(kind, client, **filters)

                    self.assertEqual((job.status, job.result["rows"]), (JobStatus.SUCCEEDED, 1))

    def client_with(self, *, narrow: tuple[str, ...], wide: tuple[str, ...]) -> APIClient:
        """A client of a user who holds `narrow` for one campus and `wide` for the school."""
        user = UserFactory(tenant=self.tenant)
        grant(user, *narrow, scope=RecordScope.CAMPUS, scope_ref=self.here.pk)
        grant(user, *wide)
        client = APIClient()
        authenticate(client, user)
        return client

    def test_xlsx_opens_as_a_workbook(self) -> None:
        self.allow(FINE_VIEW, FINE_EXPORT)

        workbook = openpyxl.load_workbook(io.BytesIO(self.exported("overdue", format="xlsx")))

        self.assertEqual(workbook.active["A1"].value, "book_issue_id")
        self.assertEqual(workbook.active.max_row, 3)

    def test_formula_in_a_title_is_neutralised(self) -> None:
        self.allow(FINE_VIEW, FINE_EXPORT)
        self.overdue_loan(make_title(self.tenant, title="=1+1"), days_late=40)

        first, *_ = self.exported_rows("overdue")

        self.assertEqual(first["book_title"], "'=1+1")


class ReportExportRequestTests(ReportExportTestCase):
    def test_exporting_needs_the_export_key_of_the_report(self) -> None:
        self.allow(FINE_EXPORT)

        self.assertEqual(self.export("overdue").status_code, 202)
        self.assertEqual(self.export("circulation").status_code, 403)

    def test_unknown_format_queues_nothing(self) -> None:
        self.allow(*EXPORT_KEYS)

        for kind in KINDS:
            with self.subTest(kind=kind):
                response = self.export(kind, format="pdf")
                self.assertEqual(response.status_code, 400)
                self.assertEqual(self.field_errors(response), {"format"})
        self.assertEqual(self.job_count(), 0)

    def test_requester_downloads_the_file(self) -> None:
        self.allow(*VIEW_KEYS, *EXPORT_KEYS)
        self.storage.presign_download.return_value = "https://storage.test/report.csv"

        for kind in KINDS:
            with self.subTest(kind=kind):
                job = self.finished(kind)
                response = self.client.post(f"/api/v1/library-exports/{job.pk}:download")
                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(
                    response.json()["data"]["download_url"], "https://storage.test/report.csv"
                )

    def queued(self, kind: str, **body) -> BackgroundJob:
        return assert_sent_on_commit(
            self,
            tasks.export_report_task,
            lambda: self.export(kind, **body),
            tenant_id=self.tenant.pk,
            actor_id=self.user.pk,
        )

    def test_job_is_sent_after_commit_and_audited(self) -> None:
        self.allow(*EXPORT_KEYS)

        for kind, job_type, dates in (
            ("circulation", REPORT_EXPORT_JOB, APRIL),
            ("overdue", FINE_REPORT_EXPORT_JOB, {}),
        ):
            with self.subTest(kind=kind):
                job = self.queued(kind, **dates)

                self.assertEqual(job.job_type, job_type)
                with tenant_context(self.tenant.id):
                    audit = AuditLog.objects.get(resource_id=job.pk)
                self.assertEqual(
                    (audit.action, audit.after),
                    (
                        "export",
                        {
                            "kind": kind,
                            "filters": {"as_of": self.today.isoformat(), **dates},
                            "format": "csv",
                        },
                    ),
                )

    def test_job_without_a_scope_key_fails(self) -> None:
        self.allow(*VIEW_KEYS, *EXPORT_KEYS)
        with tenant_context(self.tenant.id):
            job = create_job(
                tenant_id=self.tenant.pk,
                job_type=REPORT_EXPORT_JOB,
                payload={
                    "kind": "circulation",
                    "filters": ReportFilters(as_of=self.today).as_payload(),
                    "format": "csv",
                },
                actor_id=self.user.pk,
            )

        tasks.export_report_task(
            tenant_id=str(self.tenant.pk), job_id=str(job.pk), actor_id=str(self.user.pk)
        )

        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=job.pk)
        self.assertEqual((job.status, job.error), (JobStatus.FAILED, MISSING_SCOPE_PERMISSION))
        self.storage.put.assert_not_called()

    def test_job_naming_no_report_fails_and_is_logged(self) -> None:
        self.allow(*VIEW_KEYS, *EXPORT_KEYS)
        payload = {
            "filters": ReportFilters(as_of=self.today).as_payload(),
            "format": "csv",
            SCOPE_PERMISSION: list(EXPORT_KEYS[:1]),
        }

        for kind in ({"kind": "unknown"}, {}):
            with self.subTest(kind=kind):
                with tenant_context(self.tenant.id):
                    job = create_job(
                        tenant_id=self.tenant.pk,
                        job_type=REPORT_EXPORT_JOB,
                        payload={**payload, **kind},
                        actor_id=self.user.pk,
                    )

                with self.assertLogs("apps.library.tasks", level="ERROR") as logs:
                    tasks.export_report_task(
                        tenant_id=str(self.tenant.pk),
                        job_id=str(job.pk),
                        actor_id=str(self.user.pk),
                    )

                self.assertIn(str(job.pk), logs.output[0])
                with tenant_context(self.tenant.id):
                    job = BackgroundJob.objects.get(pk=job.pk)
                self.assertEqual((job.status, job.error), (JobStatus.FAILED, tasks.EXPORT_FAILED))

    def test_filters_survive_the_job_payload(self) -> None:
        filters = ReportFilters(
            as_of=april(30),
            campus_id=uuid.uuid4(),
            category_id=uuid.uuid4(),
            class_id=uuid.uuid4(),
            member_type="staff",
            start_date=april(1),
            end_date=april(2),
            view="idle",
        )

        for original in (filters, ReportFilters(as_of=april(30))):
            self.assertEqual(ReportFilters.from_payload(original.as_payload()), original)
