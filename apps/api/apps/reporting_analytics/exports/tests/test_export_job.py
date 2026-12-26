"""The export job, its file and its download."""

from __future__ import annotations

import datetime
import io
from decimal import Decimal
from unittest import mock

from celery.exceptions import SoftTimeLimitExceeded
from django.utils import timezone
from openpyxl import load_workbook

from apps.fees_finance.tests.factories import disable_feature, enable_feature, jwt_only_client
from apps.hr_leave.features import ATTENDANCE_FEATURE, HR_FEATURE
from apps.hr_leave.reports.viewset import REPORT_EXPORT, REPORT_VIEW
from apps.hr_leave.tests.factories import (
    LeaveBalanceFactory,
    LeavePolicyFactory,
    LeaveTypeFactory,
    StaffFactory,
)
from apps.library.models import LoanStatus
from apps.library.tests.factories import make_copy, make_loan, make_member, make_title
from apps.reporting_analytics.exports import services
from apps.reporting_analytics.exports.tests.base import EXPORT, ExportTestCase
from apps.reporting_analytics.tasks import EXPORT_FAILED, EXPORT_TIMED_OUT
from apps.reporting_analytics.tests.factories import RecordingBuilder
from apps.school_organization.tests.factories import CampusFactory, UserFactory, grant
from core.api.exceptions import DomainRuleViolation
from core.exports import tabular
from core.files.models import File
from core.jobs.models import BackgroundJob
from core.reports.registry import registry
from core.reports.tests.support import (
    SOURCE_EXPORT_KEY,
    SOURCE_FEATURE,
    VIEW_KEY,
    fake_report,
    only_reports,
)
from core.reports.types import Column, FilterSpec
from core.tenancy.context import tenant_context

APRIL = {"name": "custom", "start_date": "2026-04-01", "end_date": "2026-04-30"}
TWO_COLUMNS = (Column("name", "text"), Column("total", "money"))


class ExportFileTests(ExportTestCase):
    def test_a_real_report_is_exported_with_its_columns(self) -> None:
        member = make_member(self.tenant, user_id=self.user.pk)
        make_loan(
            member,
            make_copy(make_title(self.tenant)),
            returned_on=datetime.date(2026, 4, 9),
            status=LoanStatus.RETURNED,
        )

        job = self.exported(key="library.circulation", period=APRIL)

        headers, *rows = self.written_rows()
        columns = registry.get("library.circulation").columns
        self.assertEqual(headers, [column.key for column in columns])
        (row,) = (dict(zip(headers, cells, strict=True)) for cells in rows)
        self.assertEqual(
            (row["month"], row["member_type"], row["issues"], row["returns"]),
            ("2026-04-01", "staff", "1", "1"),
        )
        with tenant_context(self.tenant.id):
            file = File.objects.get(pk=job.result["result_file_id"])
        self.assertEqual(
            (file.original_name, file.purpose, file.created_by),
            (
                "library-circulation-2026-04-01-to-2026-04-30.csv",
                "reports.export",
                self.user.pk,
            ),
        )

    def test_the_file_has_the_declared_columns_in_order(self) -> None:
        rows = [{"total": "5.00", "phone": "0300", "name": "Amina"}]
        self.register(columns=TWO_COLUMNS, build=RecordingBuilder(rows))

        self.exported()

        self.assertEqual(self.written_rows(), [["name", "total"], ["Amina", "5.00"]])

    def test_a_file_without_rows_keeps_its_headers(self) -> None:
        self.register(columns=TWO_COLUMNS)

        self.exported()
        self.assertEqual(self.written_rows(), [["name", "total"]])
        job = self.exported(format="xlsx")

        sheet = load_workbook(io.BytesIO(self.written())).worksheets[0]
        self.assertEqual([[cell.value for cell in row] for row in sheet], [["name", "total"]])
        self.assertEqual(job.result["rows"], 0)

    def test_yes_no_columns_are_written_as_words(self) -> None:
        columns = (Column("name", "text"), Column("paid", "boolean"))
        rows = [{"name": name, "paid": paid} for name, paid in (("A", True), ("B", False))]
        self.register(columns=columns, build=RecordingBuilder([*rows, {"name": "C", "paid": None}]))

        self.exported()

        self.assertEqual(
            self.written_rows(), [["name", "paid"], ["A", "Yes"], ["B", "No"], ["C", ""]]
        )

    def test_a_negative_number_is_exported_as_a_number(self) -> None:
        for feature in (HR_FEATURE, ATTENDANCE_FEATURE):
            enable_feature(self.tenant, feature)
        grant(self.user, REPORT_VIEW, REPORT_EXPORT)
        with tenant_context(self.tenant.id):
            leave_type = LeaveTypeFactory(tenant=self.tenant)
            LeaveBalanceFactory(
                tenant=self.tenant,
                staff=StaffFactory(tenant=self.tenant, campus=CampusFactory(tenant=self.tenant)),
                leave_type=leave_type,
                leave_policy=LeavePolicyFactory(tenant=self.tenant, leave_type=leave_type),
                period_start=datetime.date(2026, 1, 1),
                period_end=datetime.date(2026, 12, 31),
                entitled_days=Decimal("12.0"),
                used_days=Decimal("14.0"),
            )

        self.exported(key="hr.leave-balance", period=APRIL)
        headers, row = self.written_rows()
        column = headers.index("available_days")
        self.assertEqual(row[column], "-2.0")
        self.exported(key="hr.leave-balance", period=APRIL, format="xlsx")

        sheet = load_workbook(io.BytesIO(self.written())).worksheets[0]
        cell = sheet.cell(row=2, column=column + 1)
        self.assertEqual((cell.data_type, cell.value, cell.number_format), ("n", -2, "0.0"))

    def test_only_number_columns_become_numbers(self) -> None:
        kinds = ("decimal", "money", "percent", "text")
        rows = [dict.fromkeys(kinds, "-1.50"), dict.fromkeys(kinds)]
        self.register(
            columns=tuple(Column(kind, kind) for kind in kinds), build=RecordingBuilder(rows)
        )

        self.exported()

        # The apostrophe marks typed text that a spreadsheet could read as a formula.
        self.assertEqual(
            self.written_rows()[1:], [["-1.50", "-1.50", "-1.50", "'-1.50"], ["", "", "", ""]]
        )

    def test_every_row_is_exported(self) -> None:
        builder = RecordingBuilder([{"name": str(n)} for n in range(1001)])
        self.register(build=builder)

        job = self.exported()

        self.assertEqual(job.result["rows"], 1001)
        self.assertEqual((builder.contexts[0].mode, builder.contexts[0].limit), ("export", None))

    def test_pdf_over_2000_rows_fails_with_clear_message(self) -> None:
        self.assertEqual(tabular.PDF_ROW_LIMIT, 2000)
        self.register(build=RecordingBuilder([{"name": str(n)} for n in range(2001)]))

        job = self.run_job(self.queued(format="pdf"))

        self.assert_no_file(
            job,
            "2001 rows is too many to print; export CSV or XLSX instead (the PDF limit is 2000).",
        )

    def test_job_delivered_twice_builds_one_file(self) -> None:
        builder = RecordingBuilder()
        self.register(build=builder)
        job = self.exported()

        self.run_job(job)

        self.assertEqual(len(builder.contexts), 1)
        self.presigner.put.assert_called_once()
        with tenant_context(self.tenant.id):
            self.assertEqual(File.objects.filter(purpose="reports.export").count(), 1)

    def test_an_unexpected_failure_shows_a_fixed_message(self) -> None:
        for raised, shown in (
            (RuntimeError("secret detail"), EXPORT_FAILED),
            (SoftTimeLimitExceeded(), EXPORT_TIMED_OUT),
        ):
            definition = fake_report(build=mock.Mock(side_effect=raised))
            with self.subTest(shown), only_reports(definition):
                self.assert_no_file(self.run_job(self.queued()), shown)

    def test_a_rule_the_report_applies_while_running_fails_with_its_own_message(self) -> None:
        refusal = DomainRuleViolation({"period": "secret detail"})
        self.register(build=mock.Mock(side_effect=refusal))

        with self.assertNoLogs("apps.reporting_analytics.tasks"):
            job = self.run_job(self.queued())

        self.assert_no_file(job, services.CANNOT_BE_MADE)


class AccessLostBeforeTheJobTests(ExportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.builder = RecordingBuilder()
        self.register(build=self.builder)
        self.job = self.queued()

    def assert_refused_job(self, error: str) -> None:
        self.assert_no_file(self.run_job(self.job), error)
        self.assertEqual(self.builder.contexts, [])

    def test_key_removed_before_job_runs_fails_the_job(self) -> None:
        self.revoke_all_keys(self.user)
        grant(self.user, VIEW_KEY, EXPORT)

        self.assert_refused_job(services.NOT_ALLOWED)

    def test_a_deactivated_person_gets_no_file(self) -> None:
        self.user.is_active = False
        self.user.save(update_fields=["is_active"])

        self.assert_refused_job(services.NOT_ALLOWED)

    def test_a_module_turned_off_before_the_job_fails_it(self) -> None:
        disable_feature(self.tenant, SOURCE_FEATURE)

        self.assert_refused_job(services.MODULE_OFF)


class FilterLostBeforeTheJobTests(ExportTestCase):
    def test_a_filter_that_can_no_longer_be_used_fails_the_job(self) -> None:
        with tenant_context(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
        self.register(filters=(FilterSpec("campus", "reference", options="campus"),))
        job = self.queued(filters={"campus": str(campus.pk)})
        with tenant_context(self.tenant.id):
            campus.deleted_at = timezone.now()
            campus.save(update_fields=["deleted_at"])

        self.assert_no_file(self.run_job(job), services.FILTERS_GONE)


class ExportAuditTests(ExportTestCase):
    def test_export_is_audited_with_row_count(self) -> None:
        rows = [{"name": "A"}, {"name": "B"}]
        self.register(
            filters=(FilterSpec("status", "enum", choices=("open",)),),
            period="range",
            build=RecordingBuilder(rows),
        )
        details = {
            "report": "library.fake",
            "format": "csv",
            "filters": {"status": "open"},
            "period": APRIL,
        }

        job = self.exported(filters={"status": "open"}, period=APRIL)
        self.download(job)

        requested = self.audited("export", job)
        made = self.audited("export_succeeded", job)
        downloaded = self.audited("export_download", job)
        self.assertEqual(requested.after, details)
        self.assertEqual(made.after, details | {"rows": 2})
        self.assertEqual(
            downloaded.after,
            details | {"rows": 2, "file_id": job.result["result_file_id"]},
        )
        self.assertEqual(
            {entry.actor_id for entry in (requested, made, downloaded)}, {self.user.pk}
        )


class ExportDownloadTests(ExportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.register()
        self.job = self.exported()

    def test_the_person_who_asked_downloads_the_file(self) -> None:
        response = self.download(self.job, jwt_only_client(self.user))

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"], {"download_url": "https://files.test/report"})
        self.assertEqual(response["Cache-Control"], "no-store")

    def test_other_users_export_is_404(self) -> None:
        colleague = UserFactory(tenant=self.tenant)
        grant(colleague, VIEW_KEY, SOURCE_EXPORT_KEY, EXPORT)

        self.assertEqual(self.download(self.job, jwt_only_client(colleague)).status_code, 404)

    def test_download_refused_after_access_is_lost(self) -> None:
        self.revoke_all_keys(self.user)
        grant(self.user, VIEW_KEY, EXPORT)

        self.assertEqual(self.download(self.job).status_code, 403)

    def test_download_refused_while_a_module_is_off(self) -> None:
        disable_feature(self.tenant, SOURCE_FEATURE)

        response = self.download(self.job)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_a_deactivated_person_cannot_download(self) -> None:
        self.user.is_active = False
        self.user.save(update_fields=["is_active"])

        self.assertEqual(self.download(self.job, jwt_only_client(self.user)).status_code, 401)

    def test_an_export_that_has_not_succeeded_is_409(self) -> None:
        self.assertEqual(self.download(self.queued()).status_code, 409)

    def test_another_kind_of_job_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            BackgroundJob.objects.filter(pk=self.job.pk).update(job_type="export.library-report")

        self.assertEqual(self.download(self.job).status_code, 404)

    def test_the_files_route_does_not_serve_it(self) -> None:
        grant(self.user, "platform.file.view")
        file_id = self.job.result["result_file_id"]

        self.assertEqual(self.client.post(f"/api/v1/files/{file_id}:download").status_code, 404)
