"""`GET /issued-certificates`: what a row shows, how the list narrows and who may read it."""

from __future__ import annotations

import datetime
import uuid

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.certificates_documents.documents.tests.base import (
    PREPARER_KEYS,
    STUDENT_VIEW,
    VIEW,
    DocumentAPITestCase,
)
from apps.certificates_documents.models import (
    CertificateStatus,
    DocumentStatus,
    GeneratedDocument,
    IssuedCertificate,
    TemplateCategory,
)
from apps.certificates_documents.registry.tests.base import CERTIFICATES
from apps.certificates_documents.registry.verification import verification_url
from apps.certificates_documents.tests.factories import (
    AcademicSessionFactory,
    IssuedCertificateFactory,
    UserFactory,
    grant,
)
from core.tenancy.context import tenant_context


class RegistryAPITestCase(DocumentAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.bonafide = self.template()

    def certificate(self, *, document: GeneratedDocument | None = None, **values):
        document = document or self.document(self.bonafide, status=DocumentStatus.ISSUED)
        with tenant_context(self.tenant.id):
            return IssuedCertificateFactory(
                tenant=self.tenant,
                generated_document=document,
                student=document.student,
                staff=document.staff,
                **values,
            )

    def listed(self, client=None, **query) -> list[str]:
        response = (client or self.client).get(CERTIFICATES, query)
        self.assertEqual(response.status_code, 200, response.json())
        return [row["id"] for row in response.json()["data"]]


class RegistryTests(RegistryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*PREPARER_KEYS)

    def test_a_row_shows_the_approver_and_the_public_link(self) -> None:
        approver = UserFactory(tenant=self.tenant, first_name="Sana", last_name="Malik")
        certificate = self.certificate(
            approved_by=approver.pk, academic_session=self.session, serial_number="BON/9"
        )

        row = self.client.get(f"{CERTIFICATES}/{certificate.pk}").json()["data"]

        self.assertEqual(row["serial_number"], "BON/9")
        self.assertEqual(row["approved_by_id"], str(approver.pk))
        self.assertEqual(row["approved_by_name"], "Sana Malik")
        self.assertEqual(row["academic_session_name"], self.session.name)
        self.assertEqual(row["verification_url"], verification_url(certificate))
        self.assertIn(certificate.verification_code, row["verification_url"])
        self.assertIs(row["has_pdf"], False)

    def test_a_row_does_not_say_who_revoked_it_or_why(self) -> None:
        """That needs `certificates.revocation.view`."""
        revoker = uuid.uuid4()
        certificate = self.certificate(
            status=CertificateStatus.REVOKED,
            revoked_at=timezone.now(),
            revoked_by=revoker,
            revoke_reason="MARKER-7731",
        )

        response = self.client.get(f"{CERTIFICATES}/{certificate.pk}")

        self.assertEqual(response.json()["data"]["status"], CertificateStatus.REVOKED)
        self.assertNotIn("MARKER-7731", response.content.decode())
        self.assertNotIn(str(revoker), response.content.decode())

    def test_the_newest_certificate_comes_first(self) -> None:
        now = timezone.now()
        old = self.certificate(issued_at=now - datetime.timedelta(days=2))
        new = self.certificate(issued_at=now)

        self.assertEqual(self.listed(), [str(new.pk), str(old.pk)])

    def test_each_filter_keeps_only_its_own_rows(self) -> None:
        with tenant_context(self.tenant.id):
            session = AcademicSessionFactory(tenant=self.tenant)
        long_ago = datetime.datetime(2020, 1, 1, tzinfo=datetime.UTC)
        wanted = self.certificate(
            certificate_type=TemplateCategory.CHARACTER_CERTIFICATE,
            academic_session=session,
            status=CertificateStatus.REVOKED,
            revoked_at=timezone.now(),
            revoked_by=self.user.pk,
            revoke_reason="Wrong name",
            issued_at=long_ago,
        )
        letter = self.certificate(
            document=self.document(
                self.staff_template(), staff=self.staff, status=DocumentStatus.ISSUED
            ),
            certificate_type=TemplateCategory.STAFF_NOC,
        )

        for query, expected in (
            ({"certificate_type": TemplateCategory.CHARACTER_CERTIFICATE}, wanted),
            ({"student_id": self.student.pk}, wanted),
            ({"academic_session_id": session.pk}, wanted),
            ({"status": CertificateStatus.REVOKED}, wanted),
            ({"issued_at__lte": "2020-01-02T00:00:00Z"}, wanted),
            ({"issued_at__gte": "2020-01-02T00:00:00Z"}, letter),
            ({"staff_id": self.staff.pk}, letter),
            ({"search": wanted.serial_number}, wanted),
        ):
            with self.subTest(query=query):
                self.assertEqual(self.listed(**query), [str(expected.pk)])

    def test_a_longer_page_costs_no_more_queries(self) -> None:
        def row() -> None:
            approver = UserFactory(tenant=self.tenant)
            self.certificate(approved_by=approver.pk, academic_session=self.session)

        row()
        self.listed()  # warms the per-tenant caches
        one_row = self.queries_of_a_page()
        row()
        row()

        self.assertEqual(self.queries_of_a_page(), one_row)

    def queries_of_a_page(self) -> int:
        with CaptureQueriesContext(connection) as queries:
            self.listed()
        return len(queries)


class RegistryAccessTests(RegistryAPITestCase):
    def test_reading_needs_the_view_key(self) -> None:
        certificate = self.certificate()
        self.allow(STUDENT_VIEW)

        self.assertEqual(self.client.get(CERTIFICATES).status_code, 403)
        self.assertEqual(self.client.get(f"{CERTIFICATES}/{certificate.pk}").status_code, 403)
        self.allow(VIEW)
        self.assertEqual(self.listed(), [str(certificate.pk)])

    def test_a_portal_login_is_refused_even_with_the_view_key(self) -> None:
        certificate = self.certificate()
        user = UserFactory(tenant=self.tenant)
        grant(user, VIEW, STUDENT_VIEW, is_restricted_principal=True)
        client = self.bearer_client(user)

        self.assertEqual(client.get(CERTIFICATES).status_code, 403)
        self.assertEqual(client.get(f"{CERTIFICATES}/{certificate.pk}").status_code, 403)

    def test_a_class_teacher_reads_their_own_section_only(self) -> None:
        user, _ = self.class_teacher()
        client = self.bearer_client(user)
        mine = self.certificate()
        other = self.certificate(
            document=self.document(
                self.bonafide, student=self.outsider(), status=DocumentStatus.ISSUED
            )
        )

        self.assertEqual(self.listed(client), [str(mine.pk)])
        self.assertEqual(client.get(f"{CERTIFICATES}/{mine.pk}").status_code, 200)
        self.assertEqual(client.get(f"{CERTIFICATES}/{other.pk}").status_code, 404)

    def test_a_row_cannot_be_written_or_deleted(self) -> None:
        self.allow_everything()
        certificate = self.certificate()

        for method in ("post", "put", "patch", "delete"):
            with self.subTest(method=method):
                response = getattr(self.client, method)(
                    f"{CERTIFICATES}/{certificate.pk}", {"holder_name": "Taken"}, format="json"
                )

                self.assertEqual(response.status_code, 405)
        with tenant_context(self.tenant.id):
            self.assertTrue(IssuedCertificate.objects.filter(holder_name="Test Holder").exists())
