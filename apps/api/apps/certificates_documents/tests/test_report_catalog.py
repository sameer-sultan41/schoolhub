"""The certificate reports in the reporting catalog: the same rows as `/certificate-reports`."""

from __future__ import annotations

import datetime

from apps.certificates_documents.approvals.eligibility import APPROVE_KEY
from apps.certificates_documents.approvals.tests.base import ApprovalAPITestCase, role_step
from apps.certificates_documents.documents.services import VIEW_KEY
from apps.certificates_documents.reports.builders import EXPORT_KEY, REVOCATION_KEY
from apps.certificates_documents.reports.tests.test_reports import IN_MARCH, ReportTestCase
from apps.certificates_documents.tests.factories import (
    CampusFactory,
    ClassFactory,
    UserFactory,
    enable_feature,
    grant,
)
from core.rbac.models import RecordScope
from core.reports.tests.parity import CatalogParityTests, ParityCase
from core.tenancy.context import tenant_context

CATALOG_URL = "/api/v1/reports"
MARCH = {"start_date": datetime.date(2026, 3, 1), "end_date": datetime.date(2026, 3, 31)}
AGEING = "certificates.pending-ageing"
REPORTS_OF_KEY = {
    EXPORT_KEY: ["certificates.issuance", "certificates.template-usage"],
    APPROVE_KEY: [AGEING],
    REVOCATION_KEY: ["certificates.revocations"],
}
QUERY_NAMES = {"class": "class_id", "section": "section_id"}


class CertificateCatalogParityTests(CatalogParityTests, ApprovalAPITestCase, ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.here = self.campus
        self.name(self.user, "Bilal", "Ahmed")
        self.approver()  # someone must be able to decide what `pending` submits
        with tenant_context(self.tenant.id):
            other_class = ClassFactory(tenant=self.tenant)
        elsewhere, _ = self.student_elsewhere(other_class)
        with tenant_context(self.tenant.id):
            elsewhere.campus = CampusFactory(tenant=self.tenant)
            elsewhere.save(update_fields=["campus", "updated_at"])
        self.taught = [
            self._revoked().serial_number,
            self.registered(issued_at=IN_MARCH, is_duplicate=True).serial_number,
        ]
        self._revoked(student=elsewhere, certificate_type="custom")
        self.pending()
        self.pending(student=elsewhere)

    def _revoked(self, **values):
        return self.revoked(created_by=self.user.pk, revoked_by=self.user.pk, **values)

    def add_rows(self) -> None:
        student = self.outsider()
        self._revoked(student=student)
        self.pending(student=student)

    def parity_cases(self) -> list[ParityCase]:
        # Template usage counts by the day a document was made, which is now.
        today, day = self.tenant.local_date(), datetime.timedelta(days=1)
        recent = {"start_date": today - day, "end_date": today + day}
        choices = {
            "certificate_type": "bonafide",
            "class": self.school_class.pk,
            "section": self.section.pk,
        }
        return [
            ParityCase("certificates.issuance", MARCH, choices),
            ParityCase(AGEING),
            ParityCase("certificates.revocations", MARCH),
            ParityCase("certificates.template-usage", recent),
        ]

    def _query(self, case: ParityCase) -> dict[str, str]:
        return {QUERY_NAMES.get(name, name): str(value) for name, value in case.filters.items()}

    def source_rows(self, client, case):
        report = case.key.removeprefix("certificates.")
        return self.rows(report, client=client, **self._query(case))

    def request_source_export(self, client, case):
        report = case.key.removeprefix("certificates.")
        path = f"/api/v1/certificate-reports/{report}:export"
        return client.post(path, self._query(case), format="json")

    def test_a_class_teacher_sees_only_their_students_certificates(self) -> None:
        teacher, _ = self.class_teacher()
        grant(teacher, EXPORT_KEY, REVOCATION_KEY, scope=RecordScope.ASSIGNED)

        for key, serials in (
            ("certificates.issuance", self.taught),
            ("certificates.revocations", self.taught[:1]),
        ):
            with self.subTest(key):
                rows = self._build(teacher, ParityCase(key, MARCH))

                self.assertCountEqual([row["serial_number"] for row in rows], serials)


class CertificateCatalogRunTests(ApprovalAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.reports")

    def reader(self, *keys: str):
        user = UserFactory(tenant=self.tenant)
        grant(user, "reports.report.run", *keys)
        return user

    def run_report(self, user, key: str, **body):
        return self.bearer_client(user).post(f"{CATALOG_URL}/{key}:run", body, format="json")

    def test_each_key_opens_only_its_own_reports(self) -> None:
        for key, reports in REPORTS_OF_KEY.items():
            with self.subTest(key):
                response = self.bearer_client(self.reader(key)).get(CATALOG_URL)

                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual([report["key"] for report in response.json()["data"]], reports)

    def test_pending_ageing_follows_approver_rights(self) -> None:
        reader = self.reader(APPROVE_KEY)
        self.pending()
        _, role = self.approver_and_role()
        self.pending_letter(role_step(role))

        def holders() -> list[str]:
            response = self.run_report(reader, AGEING)
            self.assertEqual(response.status_code, 200, response.content)
            return [row["holder_name"] for row in response.json()["data"]["rows"]]

        self.assertEqual(holders(), ["Ayesha Khan"])
        grant(reader, VIEW_KEY)
        self.assertCountEqual(holders(), ["Ayesha Khan", self.staff.full_name])

    def test_a_range_to_the_last_possible_day_is_refused(self) -> None:
        reader = self.reader(EXPORT_KEY, REVOCATION_KEY)
        period = {"name": "custom", "start_date": "9999-12-30", "end_date": "9999-12-31"}

        for key in (*REPORTS_OF_KEY[EXPORT_KEY], *REPORTS_OF_KEY[REVOCATION_KEY]):
            with self.subTest(key):
                response = self.run_report(reader, key, period=period)

                self.assertEqual(response.status_code, 422, response.content)
                self.assertEqual(self.field_errors(response), {"period"})
