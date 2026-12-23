from __future__ import annotations

import csv
import datetime
import io
import uuid
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.certificates_documents.approvals.eligibility import APPROVE_KEY
from apps.certificates_documents.approvals.tests.base import (
    ANY,
    ApprovalAPITestCase,
    role_step,
)
from apps.certificates_documents.documents.services import VIEW_KEY
from apps.certificates_documents.job_requester import MODULE_OFF
from apps.certificates_documents.models import CertificateApproval, CertificateStatus
from apps.certificates_documents.registry.services import REVOKE_KEY
from apps.certificates_documents.registry.tests.base import IssueAPITestCase
from apps.certificates_documents.reports import builders, services
from apps.certificates_documents.reports.builders import EXPORT_KEY, REVOCATION_KEY
from apps.certificates_documents.reports.tests.base import REPORTS, ReportMixin
from apps.certificates_documents.tasks import (
    REPORT_EXPORT_JOB_FAILED,
    export_certificate_report_task,
)
from apps.certificates_documents.tests.factories import (
    AcademicSessionFactory,
    ClassFactory,
    SectionFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    UserFactory,
    disable_feature,
    grant,
)
from apps.school_organization.tests.factories import grant_default_role
from core.audit.models import AuditLog
from core.exports import tabular
from core.files.models import File
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.tests.base import assert_sent_on_commit
from core.rbac.cache import evict_rbac_caches
from core.rbac.models import RecordScope, UserRole
from core.tenancy.context import tenant_context
from core.tenancy.models import Tenant

ISSUANCE = "issuance"
AGEING = "pending-ageing"
REVOCATIONS = "revocations"
USAGE = "template-usage"
KEYS = {
    ISSUANCE: EXPORT_KEY,
    AGEING: APPROVE_KEY,
    REVOCATIONS: REVOCATION_KEY,
    USAGE: EXPORT_KEY,
}

MARCH = {"start_date": "2026-03-01", "end_date": "2026-03-31"}
IN_MARCH = datetime.datetime(2026, 3, 10, 9, tzinfo=datetime.UTC)
REASON = "REASON-MARKER"
CODE = "CODE-MARKER".ljust(43, "x")


def filters_of(report: str) -> dict:
    return {} if report == AGEING else MARCH


class ReportTestCase(ReportMixin, IssueAPITestCase):
    """`self.user` may read the three range reports for the whole school."""

    def setUp(self) -> None:
        super().setUp()
        self.allow(EXPORT_KEY, REVOCATION_KEY)

    def person(self, first_name: str, last_name: str):
        user = UserFactory(tenant=self.tenant)
        self.name(user, first_name, last_name)
        return user

    def name(self, user, first_name: str, last_name: str) -> None:
        user.first_name, user.last_name = first_name, last_name
        user.save(update_fields=["first_name", "last_name"])

    def today(self) -> dict:
        today = self.tenant.local_date().isoformat()
        return {"start_date": today, "end_date": today}

    def revoked(self, **values):
        """Issued on 10 March and revoked two days later."""
        return self.registered(
            **{
                "issued_at": IN_MARCH,
                "status": CertificateStatus.REVOKED,
                "revoked_at": IN_MARCH + datetime.timedelta(days=2),
                "revoked_by": uuid.uuid4(),
                "revoke_reason": REASON,
                **values,
            }
        )

    def serials(self, **query) -> list[str]:
        return [row["serial_number"] for row in self.rows(ISSUANCE, **MARCH, **query)]

    def student_elsewhere(self, school_class):
        """A student in a new section of ``school_class``, and the section."""
        with tenant_context(self.tenant.id):
            section = SectionFactory(
                tenant=self.tenant, school_class=school_class, campus=self.campus
            )
            student = StudentFactory(tenant=self.tenant, campus=self.campus)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=student,
                academic_session=self.session,
                school_class=school_class,
                section=section,
            )
        return student, section


class RegisterTests(ReportTestCase):
    def test_report_figures_match_registry(self) -> None:
        """Issued, revoked and duplicated through the API, then counted in each report."""
        self.allow(REVOKE_KEY)
        self.name(self.user, "Bilal", "Ahmed")
        template = self.template()
        revoked = self.issued(self.approved(template))
        original = self.issued(self.approved(template))
        self.assertEqual(self.post_revoke(revoked, reason=REASON).status_code, 200)
        duplicate = self.duplicated(original)
        self.document(template)
        today = self.today()

        issuance = self.rows(ISSUANCE, **today)
        revocations = self.rows(REVOCATIONS, **today)
        usage = self.rows(USAGE, **today)

        self.assertEqual(
            issuance,
            [
                {
                    "serial_number": certificate.serial_number,
                    "certificate_type": template.category,
                    "holder_name": "Ayesha Khan",
                    "issued_on": today["end_date"],
                    "issued_by": "Bilal Ahmed",
                    "is_duplicate": is_duplicate,
                    "status": status,
                }
                for certificate, is_duplicate, status in (
                    (revoked, False, "revoked"),
                    (original, False, "issued"),
                    (duplicate, True, "issued"),
                )
            ],
        )
        self.assertEqual(
            revocations,
            [
                {
                    "serial_number": revoked.serial_number,
                    "certificate_type": template.category,
                    "holder_name": "Ayesha Khan",
                    "issued_on": today["end_date"],
                    "revoked_on": today["end_date"],
                    "revoked_by": "Bilal Ahmed",
                    "reason": REASON,
                }
            ],
        )
        self.assertEqual(
            usage,
            [
                {
                    "template_name": template.name,
                    "template_code": template.code,
                    "certificate_type": template.category,
                    "locale": template.locale,
                    "version": template.version,
                    # Two certificates, the duplicate's own document and a draft.
                    "generated_count": 4,
                    "issued_count": 3,
                }
            ],
        )

    def test_issuance_filters_by_section_and_issuer(self) -> None:
        issuer = self.person("Fatima", "Siddiqui")
        with tenant_context(self.tenant.id):
            other_class = ClassFactory(tenant=self.tenant)
        classmate, other_section = self.student_elsewhere(self.school_class)
        stranger, _ = self.student_elsewhere(other_class)
        here = self.registered(issued_at=IN_MARCH, created_by=issuer.pk).serial_number
        beside = self.registered(issued_at=IN_MARCH, student=classmate).serial_number
        away = self.registered(
            issued_at=IN_MARCH, student=stranger, certificate_type="custom"
        ).serial_number

        for query, expected in (
            ({}, {here, beside, away}),
            ({"section_id": self.section.pk}, {here}),
            ({"section_id": other_section.pk}, {beside}),
            ({"class_id": self.school_class.pk}, {here, beside}),
            ({"class_id": other_class.pk, "section_id": self.section.pk}, set()),
            ({"issued_by": issuer.pk}, {here}),
            ({"issued_by": issuer.pk, "section_id": other_section.pk}, set()),
            ({"certificate_type": "custom"}, {away}),
        ):
            with self.subTest(query=query):
                self.assertEqual(set(self.serials(**query)), expected)

    def test_a_section_filter_uses_the_certificates_own_session(self) -> None:
        """A student who moved on is still counted in the section they were in when it was made."""
        serial = self.registered(issued_at=IN_MARCH).serial_number
        year = datetime.timedelta(days=366)
        with tenant_context(self.tenant.id):
            next_session = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=self.session.start_date + year,
                end_date=self.session.end_date + year,
            )
            next_section = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=self.campus
            )
        self.enrol(self.student, section=next_section, session=next_session)

        self.assertEqual(self.serials(section_id=self.section.pk), [serial])
        self.assertEqual(self.serials(section_id=next_section.pk), [])

    def test_a_range_includes_both_days_in_the_schools_time_zone(self) -> None:
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])
        first = datetime.datetime(2026, 2, 28, 19, tzinfo=datetime.UTC)  # 1 March, 00:00
        after = datetime.datetime(2026, 3, 2, 19, tzinfo=datetime.UTC)  # 3 March, 00:00
        second = datetime.timedelta(seconds=1)
        _, opening, closing, _ = (
            self.revoked(issued_at=moment, revoked_at=moment).serial_number
            for moment in (first - second, first, after - second, after)
        )

        for report in (ISSUANCE, REVOCATIONS):
            with self.subTest(report=report):
                rows = self.rows(report, start_date="2026-03-01", end_date="2026-03-02")

                self.assertEqual(
                    [(row["serial_number"], row["issued_on"]) for row in rows],
                    [(opening, "2026-03-01"), (closing, "2026-03-02")],
                )

    def test_a_range_is_required_ordered_and_limited(self) -> None:
        for report in (ISSUANCE, REVOCATIONS, USAGE):
            for query, fields in (
                ({}, {"start_date", "end_date"}),
                ({"start_date": "2026-03-02", "end_date": "2026-03-01"}, {"end_date"}),
                ({"start_date": "2025-01-01", "end_date": "2026-01-02"}, {"end_date"}),
                ({"start_date": "9999-12-30", "end_date": "9999-12-31"}, {"end_date"}),
            ):
                for send in (self.read, self.post_export):
                    with self.subTest(report=report, query=query, send=send.__name__):
                        response = send(report, **query)

                        self.assertEqual(response.status_code, 400, response.content)
                        self.assertEqual(self.field_errors(response), fields)
        with self.subTest("the longest range"):
            self.rows(ISSUANCE, start_date="2025-01-01", end_date="2026-01-01")

    def test_only_the_revocation_log_says_who_revoked_and_why(self) -> None:
        revoker = self.person("Fatima", "Siddiqui")
        self.revoked(revoked_by=revoker.pk)

        for report, query in ((ISSUANCE, MARCH), (USAGE, self.today())):
            with self.subTest(report=report):
                self.assertEqual(len(self.rows(report, **query)), 1)
                text = self.read(report, **query).content.decode()
                for hint in (REASON, "Fatima", str(revoker.pk), "2026-03-12"):
                    self.assertNotIn(hint, text)
        [row] = self.rows(ISSUANCE, **MARCH)
        self.assertEqual(row["status"], "revoked")
        [row] = self.rows(REVOCATIONS, **MARCH)
        self.assertEqual((row["reason"], row["revoked_by"]), (REASON, "Fatima Siddiqui"))

    def test_a_person_without_a_name_is_not_shown_by_email(self) -> None:
        self.registered(issued_at=IN_MARCH, created_by=self.person("", "").pk)

        [row] = self.rows(ISSUANCE, **MARCH)

        self.assertIsNone(row["issued_by"])

    def test_no_report_shows_a_verification_code_or_a_merge_value(self) -> None:
        self.revoked(verification_code=CODE)

        for report, query in ((ISSUANCE, MARCH), (REVOCATIONS, MARCH), (USAGE, self.today())):
            with self.subTest(report=report):
                self.assertEqual(len(self.rows(report, **query)), 1)
                shown = self.read(report, **query).content.decode()
                exported = self.run_export(self.queue_export(report, **query))
                self.assertEqual(len(exported), 1)
                for marker in (CODE, "MERGE-MARKER"):
                    self.assertNotIn(marker, shown)
                    self.assertNotIn(marker, str(exported))

    def test_each_report_covers_only_the_readers_records(self) -> None:
        teacher, _ = self.class_teacher()
        grant(teacher, EXPORT_KEY, REVOCATION_KEY, scope=RecordScope.ASSIGNED)
        client = self.bearer_client(teacher)
        taught = self.revoked().serial_number
        self.revoked(student=self.outsider())

        for report in (ISSUANCE, REVOCATIONS):
            with self.subTest(report=report):
                rows = self.rows(report, client=client, **MARCH)
                self.assertEqual([row["serial_number"] for row in rows], [taught])
        with self.subTest(report=USAGE):
            rows = self.rows(USAGE, client=client, **self.today())
            self.assertEqual([row["generated_count"] for row in rows], [1])


class KeyTests(ReportTestCase):
    def test_school_owner_reads_revocations_and_no_other_report(self) -> None:
        """With the keys the role has by default; a school may grant its owner more."""
        owner = UserFactory(tenant=self.tenant)
        grant_default_role(owner, "school_owner")
        client = self.bearer_client(owner)
        serial = self.revoked().serial_number

        [row] = self.rows(REVOCATIONS, client=client, **MARCH)
        self.assertEqual((row["serial_number"], row["reason"]), (serial, REASON))
        self.assertEqual(self.post_export(REVOCATIONS, client=client, **MARCH).status_code, 202)
        for report in (ISSUANCE, AGEING, USAGE):
            for send in (self.read, self.post_export):
                with self.subTest(report=report, send=send.__name__):
                    response = send(report, client=client, **filters_of(report))
                    self.assertEqual(response.status_code, 403)

    def test_every_route_of_a_report_needs_that_reports_key(self) -> None:
        for report, key in KEYS.items():
            without, holder = UserFactory(tenant=self.tenant), UserFactory(tenant=self.tenant)
            grant(without, *({*KEYS.values(), VIEW_KEY} - {key}))
            grant(holder, key)
            for user, codes in ((without, (403, 403, 403)), (holder, (200, 202, 404))):
                with self.subTest(report=report, holds_the_key=user is holder):
                    self.assertEqual(self.codes(report, self.bearer_client(user)), codes)

    def codes(self, report: str, client) -> tuple[int, ...]:
        """The read's, the export's and the download's (of a job that does not exist)."""
        query = filters_of(report)
        return (
            self.read(report, client=client, **query).status_code,
            self.post_export(report, client=client, **query).status_code,
            client.get(f"{REPORTS}/{report}/exports/{uuid.uuid4()}:download").status_code,
        )

    def test_a_school_without_the_module_is_refused(self) -> None:
        self.allow(APPROVE_KEY)
        disable_feature(self.tenant, "module.certificates")

        for report in KEYS:
            query = filters_of(report)
            for response in (
                self.read(report, **query),
                self.post_export(report, **query),
                self.client.get(f"{REPORTS}/{report}/exports/{uuid.uuid4()}:download"),
            ):
                with self.subTest(path=response.request["PATH_INFO"]):
                    self.assertEqual(response.status_code, 403)
                    self.assertEqual(response.json()["error"]["code"], "module_disabled")


class AgeingTests(ReportMixin, ApprovalAPITestCase):
    """`self.user` submits; each test reads as an approver."""

    def submitted_at(self, document, moment: datetime.datetime) -> None:
        with tenant_context(self.tenant.id):
            CertificateApproval.objects.filter(generated_document=document).update(
                created_at=moment
            )

    def test_ageing_uses_school_date(self) -> None:
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])
        client = self.bearer_client(self.approver())
        self.approver()
        template = self.template(approval_chain=[ANY, ANY])
        document = self.pending(template=template)
        # 2 March in Karachi, still 1 March in UTC.
        self.submitted_at(document, datetime.datetime(2026, 3, 1, 20, tzinfo=datetime.UTC))

        with mock.patch.object(Tenant, "local_date", return_value=datetime.date(2026, 3, 5)):
            rows = self.rows(AGEING, client=client)

        self.assertEqual(
            rows,
            [
                {
                    "template_name": template.name,
                    "certificate_type": template.category,
                    "holder_name": "Ayesha Khan",
                    "current_level": 1,
                    "level_count": 2,
                    "submitted_on": "2026-03-02",
                    "days_waiting": 3,
                }
            ],
        )

    def test_the_longest_wait_comes_first(self) -> None:
        client = self.bearer_client(self.approver())
        letter, certificate = self.pending_letter(), self.pending()
        self.submitted_at(letter, datetime.datetime(2026, 3, 9, 9, tzinfo=datetime.UTC))
        self.submitted_at(certificate, datetime.datetime(2026, 3, 2, 9, tzinfo=datetime.UTC))

        rows = self.rows(AGEING, client=client)

        self.assertEqual(
            [row["holder_name"] for row in rows], ["Ayesha Khan", self.staff.full_name]
        )

    def test_ageing_lists_only_what_the_reader_may_decide_or_view(self) -> None:
        reader = self.approver()
        self.document()
        self.pending()
        _, role = self.approver_and_role()
        self.pending_letter(role_step(role))

        rows = self.rows(AGEING, client=self.bearer_client(reader))
        self.assertEqual([row["holder_name"] for row in rows], ["Ayesha Khan"])

        grant(reader, VIEW_KEY)
        rows = self.rows(AGEING, client=self.bearer_client(reader))
        self.assertCountEqual(
            [row["holder_name"] for row in rows], ["Ayesha Khan", self.staff.full_name]
        )

    def test_ageing_runs_as_many_queries_for_four_documents_as_for_one(self) -> None:
        client = self.bearer_client(self.approver())
        self.pending()
        self.rows(AGEING, client=client)  # Fills the permission and feature caches.
        with CaptureQueriesContext(connection) as one:
            self.assertEqual(len(self.rows(AGEING, client=client)), 1)
        for _ in range(3):
            self.pending(student=self.outsider())

        with CaptureQueriesContext(connection) as four:
            self.assertEqual(len(self.rows(AGEING, client=client)), 4)

        self.assertEqual(len(four), len(one))

    def test_an_ageing_export_has_the_rows_the_read_shows(self) -> None:
        reader = self.approver()
        self.pending()
        _, role = self.approver_and_role()
        self.pending_letter(role_step(role))
        client = self.bearer_client(reader)
        [shown] = self.rows(AGEING, client=client)

        [exported] = self.run_export(self.queue_export(AGEING, client=client), user=reader)

        self.assertEqual({**exported, "submitted_on": str(exported["submitted_on"])}, shown)


class ExportTests(ReportTestCase):
    def test_export_recomputes_requester_scope(self) -> None:
        """The teacher loses the section between asking and the job running."""
        teacher, _ = self.class_teacher()
        grant(teacher, EXPORT_KEY, scope=RecordScope.ASSIGNED)
        client = self.bearer_client(teacher)
        serial = self.registered(issued_at=IN_MARCH).serial_number
        before = self.queue_export(ISSUANCE, client=client, **MARCH)
        after = self.queue_export(ISSUANCE, client=client, **MARCH)

        rows = self.run_export(before, user=teacher)
        self.assertEqual([row["serial_number"] for row in rows], [serial])
        with tenant_context(self.tenant.id):
            self.section.class_teacher_staff_id = None
            self.section.save(update_fields=["class_teacher_staff_id", "updated_at"])

        self.assertEqual(self.run_export(after, user=teacher), [])
        self.assertEqual((after.status, after.result["rows"]), (JobStatus.SUCCEEDED, 0))

    def test_formula_cells_are_neutralised(self) -> None:
        self.revoked(holder_name="=1+1", revoke_reason="@SUM(A1)")

        for report, cells in (
            (ISSUANCE, {"holder_name": "'=1+1"}),
            (REVOCATIONS, {"holder_name": "'=1+1", "reason": "'@SUM(A1)"}),
        ):
            with self.subTest(report=report):
                job = self.queue_export(report, **MARCH)
                with mock.patch.object(
                    services, "create_ready_file", wraps=services.create_ready_file
                ) as store:
                    self.run_export(job)

                text = store.call_args.kwargs["data"].decode()
                [row] = csv.DictReader(io.StringIO(text))
                self.assertEqual({name: row[name] for name in cells}, cells)

    def test_an_export_applies_the_filters_of_the_request(self) -> None:
        issuer = self.person("Fatima", "Siddiqui").pk
        classmate, _ = self.student_elsewhere(self.school_class)
        later = IN_MARCH + datetime.timedelta(days=60)
        kept = self.registered(issued_at=IN_MARCH, created_by=issuer).serial_number
        self.registered(issued_at=IN_MARCH)
        self.registered(issued_at=IN_MARCH, created_by=issuer, certificate_type="custom")
        self.registered(issued_at=later, created_by=issuer)
        self.registered(issued_at=IN_MARCH, created_by=issuer, student=classmate)

        job = self.queue_export(
            ISSUANCE,
            **MARCH,
            certificate_type="bonafide",
            class_id=str(self.school_class.pk),
            section_id=str(self.section.pk),
            issued_by=str(issuer),
        )

        self.assertEqual([row["serial_number"] for row in self.run_export(job)], [kept])

    def test_each_format_makes_its_own_file(self) -> None:
        self.registered(issued_at=IN_MARCH)

        for fmt, (mime_type, extension) in tabular.FORMATS.items():
            with self.subTest(format=fmt):
                job = self.queue_export(ISSUANCE, **MARCH, format=fmt)
                self.run_export(job)

                self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
                with tenant_context(self.tenant.id):
                    file = File.objects.get(pk=job.result["result_file_id"])
                self.assertEqual(file.mime_type, mime_type)
                self.assertEqual(file.original_name, f"certificates-issuance.{extension}")
        self.assertEqual(self.post_export(ISSUANCE, **MARCH, format="docx").status_code, 400)

    def test_an_export_is_sent_on_commit_and_audited(self) -> None:
        job = assert_sent_on_commit(
            self,
            export_certificate_report_task,
            lambda: self.client.post(f"{REPORTS}/{ISSUANCE}:export", MARCH, format="json"),
            tenant_id=self.tenant.pk,
            actor_id=self.user.pk,
        )

        with tenant_context(self.tenant.id):
            audited = AuditLog.objects.filter(action="export", resource_id=job.pk)
            self.assertEqual([row.actor_id for row in audited], [self.user.pk])

    def test_a_read_over_the_ceiling_becomes_a_csv_job(self) -> None:
        self.registered(issued_at=IN_MARCH)
        self.registered(issued_at=IN_MARCH)

        with mock.patch.object(builders, "SYNCHRONOUS_ROW_LIMIT", 2):
            self.assertEqual(len(self.rows(ISSUANCE, **MARCH)), 2)
        with (
            mock.patch.object(builders, "SYNCHRONOUS_ROW_LIMIT", 1),
            self.captureOnCommitCallbacks(),
        ):
            response = self.read(ISSUANCE, **MARCH)

        self.assertEqual(response.status_code, 202)
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])
        self.assertEqual(job.payload["format"], "csv")
        self.assertEqual(len(self.run_export(job)), 2)

    def test_too_many_rows_for_a_pdf_says_so(self) -> None:
        self.registered(issued_at=IN_MARCH)
        self.registered(issued_at=IN_MARCH)
        job = self.queue_export(ISSUANCE, **MARCH, format="pdf")

        with mock.patch.object(tabular, "PDF_ROW_LIMIT", 1):
            self.run_export(job)

        self.assertEqual(job.status, JobStatus.FAILED)
        self.assertIn("export CSV or XLSX instead", job.error)

    def test_a_failure_shows_a_fixed_message_and_logs_no_values(self) -> None:
        job = self.queue_export(REVOCATIONS, **MARCH)

        with (
            mock.patch.object(services, "export_report", side_effect=ValueError(REASON)),
            self.assertLogs("apps.certificates_documents.tasks", "ERROR") as logs,
        ):
            self.run_export(job)

        self.assert_failed(job, REPORT_EXPORT_JOB_FAILED)
        self.assertNotIn(REASON, "".join(logs.output))


class RequesterRecheckTests(ReportTestCase):
    """What the requester or the school lost between the request and the run fails the job."""

    def setUp(self) -> None:
        super().setUp()
        self.revoked()
        self.job = self.queue_export(REVOCATIONS, **MARCH)

    def test_a_requester_who_lost_the_reports_key_gets_no_file(self) -> None:
        with tenant_context(self.tenant.id):
            UserRole.objects.filter(user=self.user).delete()
        evict_rbac_caches([self.user.pk])
        grant(self.user, EXPORT_KEY)

        self.assertIsNone(self.run_export(self.job))
        self.assert_failed(self.job, services.REQUESTER_NOT_ALLOWED)

    def test_a_deactivated_requester_gets_no_file(self) -> None:
        self.user.is_active = False
        self.user.save(update_fields=["is_active"])

        self.assertIsNone(self.run_export(self.job))
        self.assert_failed(self.job, services.REQUESTER_GONE)

    def test_a_school_that_turned_the_module_off_gets_no_file(self) -> None:
        disable_feature(self.tenant, "module.certificates")

        self.assertIsNone(self.run_export(self.job))
        self.assert_failed(self.job, MODULE_OFF)


class DownloadTests(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.revoked()
        self.job = self.queue_export(REVOCATIONS, **MARCH)

    def download(self, *, report: str = REVOCATIONS, client=None):
        return (client or self.client).get(f"{REPORTS}/{report}/exports/{self.job.pk}:download")

    def test_the_requester_downloads_the_file_once_it_is_ready(self) -> None:
        self.assertEqual(self.download().status_code, 404)
        self.run_export(self.job)

        response = self.download()

        self.assertEqual(response.status_code, 200, response.content)
        with tenant_context(self.tenant.id):
            file = File.objects.get(pk=self.job.result["result_file_id"])
        self.assertIn(file.storage_key, response.json()["data"]["download_url"])

    def test_nobody_else_and_no_other_report_reaches_the_file(self) -> None:
        self.run_export(self.job)
        colleague = UserFactory(tenant=self.tenant)
        grant(colleague, *{*KEYS.values()})

        self.assertEqual(self.download(client=self.bearer_client(colleague)).status_code, 404)
        self.assertEqual(self.download(report=ISSUANCE).status_code, 404)

    def test_the_file_closes_a_day_after_it_was_made(self) -> None:
        self.run_export(self.job)
        minute = datetime.timedelta(minutes=1)

        for age, expected in (
            (services.DOWNLOAD_WINDOW - minute, 200),
            (services.DOWNLOAD_WINDOW + minute, 404),
        ):
            with self.subTest(age=age):
                with tenant_context(self.tenant.id):
                    BackgroundJob.objects.filter(pk=self.job.pk).update(
                        finished_at=timezone.now() - age
                    )

                self.assertEqual(self.download().status_code, expected)

    def test_the_general_files_route_does_not_serve_the_file(self) -> None:
        self.run_export(self.job)
        self.allow("platform.file.view")

        response = self.client.get(f"/api/v1/files/{self.job.result['result_file_id']}")

        self.assertEqual(response.status_code, 404)
