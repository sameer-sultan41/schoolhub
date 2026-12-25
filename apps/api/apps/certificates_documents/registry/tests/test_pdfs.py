"""An issued certificate's PDF: rendered once from frozen values, then stored, told and served.

`render_pdf` is a stand-in in every test but one, so that a test reads the page it was given and
decides what happens while it runs.
"""

from __future__ import annotations

import datetime
import io
import uuid
from base64 import b64encode
from unittest import mock

from celery.exceptions import SoftTimeLimitExceeded
from django.conf import settings
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.certificates_documents.documents.tests.base import PREPARER_KEYS, field
from apps.certificates_documents.models import (
    CertificateStatus,
    DocumentStatus,
    GeneratedDocument,
    IssuedCertificate,
    TemplateStatus,
)
from apps.certificates_documents.my_certificates.tests.base import (
    MY_CERTIFICATES,
    PortalAPITestCase,
)
from apps.certificates_documents.notifications import ISSUED
from apps.certificates_documents.registry import pdfs
from apps.certificates_documents.registry.tests.base import CERTIFICATES, IssueAPITestCase
from apps.certificates_documents.registry.verification import verification_url
from apps.certificates_documents.rendering.qr import qr_data_uri
from apps.certificates_documents.tasks import (
    RENDER_JOB_FAILED,
    RENDER_JOB_TIMED_OUT,
    notify_certificate_issued,
    render_certificates_task,
)
from apps.certificates_documents.tests.factories import (
    IssuedCertificateFactory,
    UserFactory,
    grant,
)
from apps.certificates_documents.uploads import CERTIFICATE_PDF, SIGNATURE
from apps.student_management.models import Student
from core.audit.models import AuditLog
from core.documents import render_pdf
from core.documents.tests.test_pdf import PNG
from core.files.models import File
from core.files.services import create_ready_file
from core.files.tests.factories import FileFactory
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.services import create_job
from core.jobs.tests.base import assert_sent_on_commit, run_on_commit
from core.notifications.models import Notification
from core.tenancy.context import tenant_context

PDF = b"%PDF-1.7 stand-in"
PRESIGNER = "apps.certificates_documents.rendering.images.get_presigner"
LOGGER = "apps.certificates_documents.registry.pdfs"


class PdfTestCase(IssueAPITestCase, PortalAPITestCase):
    """`self.user` issues; `self.portal` is a guardian of `self.student`."""

    def setUp(self) -> None:
        super().setUp()
        patcher = mock.patch.object(pdfs, "render_pdf", return_value=PDF)
        self.render_pdf = patcher.start()
        self.addCleanup(patcher.stop)

    def issue_and_render(self, document: GeneratedDocument) -> IssuedCertificate:
        """Issue ``document`` and run the tasks that its commit queues."""
        response = run_on_commit(self, lambda: self.issue(document))
        self.assertEqual(response.status_code, 202, response.json())
        return self.certificate_of(document)

    def retry(self, certificate: IssuedCertificate, *, client=None):
        return (client or self.client).post(f"{CERTIFICATES}/{certificate.pk}:render")

    def download(self, certificate: IssuedCertificate, *, client=None):
        return (client or self.client).get(f"{CERTIFICATES}/{certificate.pk}:download")

    def portal_download(self, certificate: IssuedCertificate, *, client=None):
        return (client or self.portal).get(
            f"{MY_CERTIFICATES}/{certificate.generated_document_id}:download"
        )

    def run_job(self, *certificates: IssuedCertificate, deliveries: int = 1) -> BackgroundJob:
        with tenant_context(self.tenant.id):
            job = create_job(
                tenant_id=self.tenant.id,
                job_type=pdfs.RENDER_JOB,
                payload={"certificate_ids": [str(one.pk) for one in certificates]},
                actor_id=self.user.pk,
            )
        with self.captureOnCommitCallbacks(execute=True):
            for _ in range(deliveries):
                render_certificates_task.delay(
                    tenant_id=str(self.tenant.id), job_id=str(job.pk), actor_id=str(self.user.pk)
                )
        with tenant_context(self.tenant.id):
            job.refresh_from_db()
        return job

    def revoke(self, certificate_id: uuid.UUID) -> None:
        with tenant_context(self.tenant.id):
            IssuedCertificate.objects.filter(pk=certificate_id).update(
                status=CertificateStatus.REVOKED,
                revoked_at=timezone.now(),
                revoked_by=self.user.pk,
                revoke_reason="Issued by mistake.",
            )

    def file_id_of(self, certificate: IssuedCertificate) -> uuid.UUID | None:
        return self.stored(certificate.generated_document_id).file_id

    def pdf_count(self) -> int:
        with tenant_context(self.tenant.id):
            return File.objects.filter(purpose=CERTIFICATE_PDF.key).count()

    def notices(self) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key=ISSUED))

    def told(self) -> list[uuid.UUID]:
        """Sorted, with a person told twice listed twice."""
        return sorted(notice.user_id for notice in self.notices())


class RenderTests(PdfTestCase):
    def test_issuing_queues_the_render_only_once_it_commits(self) -> None:
        document = self.approved()

        job = assert_sent_on_commit(
            self,
            render_certificates_task,
            lambda: self.issue(document),
            tenant_id=self.tenant.id,
            actor_id=self.user.pk,
        )

        certificate = self.certificate_of(document)
        self.assertEqual(job.payload, {"certificate_ids": [str(certificate.pk)]})

    def test_a_real_render_stores_a_pdf_that_only_its_own_routes_serve(self) -> None:
        self.render_pdf.side_effect = render_pdf

        with mock.patch.object(pdfs, "create_ready_file", wraps=create_ready_file) as store:
            certificate = self.issue_and_render(self.approved())

        self.assertTrue(store.call_args.kwargs["data"].startswith(b"%PDF"))
        with tenant_context(self.tenant.id):
            file = File.objects.get(pk=self.file_id_of(certificate))
        self.assertEqual(file.purpose, CERTIFICATE_PDF.key)
        self.assertIs(CERTIFICATE_PDF.module_gated, True)
        self.assertEqual(file.original_name, f"{certificate.serial_number.replace('/', '-')}.pdf")

    def test_the_page_carries_the_serial_the_link_and_its_qr_code(self) -> None:
        certificate = self.issue_and_render(self.approved())

        page = self.render_pdf.call_args.args[0]
        link = verification_url(certificate)
        self.assertIn(certificate.serial_number, page)
        self.assertIn(link, page)
        self.assertIn(qr_data_uri(link), page)

    def test_the_approver_is_printed_by_name_and_never_by_email(self) -> None:
        principal = {"title": "Principal", "name_source": "approver"}
        template = self.template(signatory_config=[principal])
        named = UserFactory(tenant=self.tenant, first_name="Sana", last_name="Malik")
        nameless = UserFactory(tenant=self.tenant, first_name="", last_name="")

        self.issue_and_render(self.approved(template, approved_by=named.pk))
        self.assertIn("Sana Malik", self.render_pdf.call_args.args[0])

        document = self.approved(template, approved_by=nameless.pk, student=self.outsider())
        self.issue_and_render(document)
        self.assertNotIn(nameless.email, self.render_pdf.call_args.args[0])

    def test_later_template_and_student_changes_do_not_alter_render(self) -> None:
        template = self.template(body_html="<p>First wording: {{student.full_name}}</p>")
        document = self.approved(template)
        self.issued(document)
        with tenant_context(self.tenant.id):
            Student.objects.filter(pk=self.student.pk).update(first_name="Renamed")
            template.status = TemplateStatus.SUPERSEDED
            template.save(update_fields=["status", "updated_at"])
        self.template(
            code=template.code, version=2, body_html="<p>Second wording: {{student.full_name}}</p>"
        )

        self.run_job(self.certificate_of(document))

        page = self.render_pdf.call_args.args[0]
        self.assertIn("First wording: Ayesha Khan", page)
        self.assertNotIn("Renamed", page)

    def test_printed_date_is_the_issue_date(self) -> None:
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])
        template = self.template(
            field("student.full_name"),
            field("document.date"),
            body_html="<p>Given on {{document.date}}</p>",
        )
        document = self.approved(template)
        self.issued(document)
        prepared = datetime.datetime(2026, 3, 2, 9, tzinfo=datetime.UTC)
        # Already 11 March at the school.
        issued = datetime.datetime(2026, 3, 10, 20, tzinfo=datetime.UTC)
        with tenant_context(self.tenant.id):
            GeneratedDocument.objects.filter(pk=document.pk).update(
                created_at=prepared, updated_at=prepared
            )
            IssuedCertificate.objects.filter(generated_document=document).update(issued_at=issued)

        self.run_job(self.certificate_of(document))

        page = self.render_pdf.call_args.args[0]
        self.assertIn("Given on 2026-03-11", page)
        self.assertIn("Issued on: 2026-03-11", page)


class RenderOnceTests(PdfTestCase):
    def test_rerun_does_not_replace_a_stored_pdf(self) -> None:
        certificate = self.issue_and_render(self.approved())
        first = self.file_id_of(certificate)
        self.assertIsNotNone(first)

        job = self.run_job(certificate)

        self.assertEqual(job.status, JobStatus.SUCCEEDED)
        self.assertEqual(self.file_id_of(certificate), first)
        self.assertEqual(self.render_pdf.call_count, 1)

    def test_a_run_that_finishes_second_keeps_the_first_pdf(self) -> None:
        document = self.approved()
        certificate = self.issued(document)
        stored_first = []

        def another_run_stores_first(page: str) -> bytes:
            self.render_pdf.side_effect = None
            pdfs.render_certificate(certificate.pk, tenant_id=self.tenant.id, actor_id=self.user.pk)
            stored_first.append(self.file_id_of(certificate))
            return PDF

        self.render_pdf.side_effect = another_run_stores_first
        job = self.run_job(certificate)

        self.assertEqual(job.result, {"rendered": 0, "failed": 0, "failures": [], "remaining": []})
        self.assertEqual([self.file_id_of(certificate)], stored_first)
        self.assertEqual(self.pdf_count(), 1)

    def test_a_job_delivered_twice_renders_once(self) -> None:
        self.render_pdf.side_effect = OSError
        certificate = self.issued(self.approved())

        with self.assertLogs(LOGGER, "ERROR"):
            self.run_job(certificate, deliveries=2)

        self.assertEqual(self.render_pdf.call_count, 1)


class RenderFailureTests(PdfTestCase):
    def test_one_failed_render_does_not_stop_the_batch(self) -> None:
        template = self.template()
        broken = self.issued(self.approved(template))
        sound = self.issued(self.approved(template, student=self.outsider()))
        self.render_pdf.side_effect = [ValueError("MARKER-7731"), PDF]

        with self.assertLogs(LOGGER, "ERROR") as logs:
            job = self.run_job(broken, sound)

        self.assertEqual(job.status, JobStatus.SUCCEEDED)
        self.assertEqual(
            job.result,
            {
                "rendered": 1,
                "failed": 1,
                "remaining": [],
                "failures": [
                    {
                        "certificate_id": str(broken.pk),
                        "serial_number": broken.serial_number,
                        "reason": pdfs.RENDER_FAILED,
                    }
                ],
            },
        )
        self.assertIsNone(self.file_id_of(broken))
        self.assertIsNotNone(self.file_id_of(sound))
        self.assertNotIn("MARKER-7731", "".join(logs.output))

    def test_a_job_that_breaks_shows_a_fixed_message(self) -> None:
        certificate = self.issued(self.approved())

        with (
            mock.patch.object(pdfs, "render_job", side_effect=ValueError("MARKER-7731")),
            self.assertLogs("apps.certificates_documents.tasks", "ERROR") as logs,
        ):
            job = self.run_job(certificate)

        self.assertEqual(job.status, JobStatus.FAILED)
        self.assertEqual(job.error, RENDER_JOB_FAILED)
        self.assertNotIn("MARKER-7731", "".join(logs.output))

    def test_a_job_out_of_time_keeps_its_pdfs_and_lists_what_is_left(self) -> None:
        template = self.template()
        first = self.issued(self.approved(template))
        second = self.issued(self.approved(template, student=self.outsider()))
        self.render_pdf.side_effect = [PDF, SoftTimeLimitExceeded()]

        job = self.run_job(first, second)

        self.assertEqual(job.status, JobStatus.FAILED)
        self.assertEqual(job.error, RENDER_JOB_TIMED_OUT)
        self.assertEqual(
            job.result,
            {
                "rendered": 1,
                "failed": 0,
                "failures": [],
                "remaining": [
                    {"certificate_id": str(second.pk), "serial_number": second.serial_number}
                ],
            },
        )
        self.assertIsNotNone(self.file_id_of(first))
        self.assertIsNone(self.file_id_of(second))

        self.render_pdf.side_effect = None
        response = run_on_commit(self, lambda: self.retry(second))

        self.assertEqual(response.status_code, 202, response.json())
        self.assertIsNotNone(self.file_id_of(second))

    def test_the_render_task_is_limited_and_has_time_to_say_so(self) -> None:
        hard = settings.CERTIFICATE_RENDER_TIME_LIMIT_SECONDS

        self.assertEqual(render_certificates_task.time_limit, hard)
        self.assertGreater(render_certificates_task.soft_time_limit, 0)
        self.assertLess(render_certificates_task.soft_time_limit, hard)

    def test_a_signature_lost_after_issue_fails_the_render_until_it_is_back(self) -> None:
        with tenant_context(self.tenant.id):
            signature = FileFactory(tenant=self.tenant, purpose=SIGNATURE.key)
        document = self.approved(
            self.template(
                signatory_config=[
                    {
                        "title": "Principal",
                        "name_source": "fixed",
                        "name": "Sana Malik",
                        "signature_file_id": str(signature.pk),
                    }
                ]
            )
        )
        with self.readable_images():
            certificate = self.issued(document)

        # The test storage opens every file as empty.
        with self.assertLogs(LOGGER, "ERROR"):
            job = self.run_job(certificate)

        self.assertEqual(job.result["failures"][0]["reason"], pdfs.IMAGE_UNAVAILABLE)
        self.assertIsNone(self.file_id_of(certificate))
        self.assertEqual(self.notices(), [])
        self.render_pdf.assert_not_called()

        with self.readable_images():
            response = run_on_commit(self, lambda: self.retry(certificate))

        self.assertEqual(response.status_code, 202, response.json())
        self.assertIsNotNone(self.file_id_of(certificate))
        # The signature itself: the QR code is a PNG too.
        self.assertIn(b64encode(PNG).decode(), self.render_pdf.call_args.args[0])

    def test_a_preview_still_renders_without_an_unreadable_signature(self) -> None:
        with tenant_context(self.tenant.id):
            signature = FileFactory(tenant=self.tenant, purpose=SIGNATURE.key)
        document = self.document(
            self.template(
                signatory_config=[
                    {
                        "title": "Principal",
                        "name_source": "fixed",
                        "signature_file_id": str(signature.pk),
                    }
                ]
            )
        )

        self.assertEqual(self.preview(document).status_code, 200)

    def readable_images(self):
        presigner = mock.Mock()
        presigner.open.side_effect = lambda *, storage_key: io.BytesIO(PNG)
        return mock.patch(PRESIGNER, return_value=presigner)


class RetryTests(PdfTestCase):
    def test_a_retry_queues_the_render_and_is_audited_without_the_code(self) -> None:
        certificate = self.issued(self.approved())

        job = assert_sent_on_commit(
            self,
            render_certificates_task,
            lambda: self.retry(certificate),
            tenant_id=self.tenant.id,
            actor_id=self.user.pk,
        )

        with tenant_context(self.tenant.id):
            log = AuditLog.objects.get(action="render", resource_id=certificate.pk)
        self.assertEqual(log.after, {"job_id": str(job.pk)})

    def test_a_certificate_with_a_pdf_is_not_rendered_again(self) -> None:
        certificate = self.issue_and_render(self.approved())

        self.assert_refused(self.retry(certificate), "file_id")

    def test_retrying_needs_the_issue_key(self) -> None:
        certificate = self.issued(self.approved())
        viewer = UserFactory(tenant=self.tenant)
        grant(viewer, *PREPARER_KEYS)
        client = self.bearer_client(viewer)

        self.assertEqual(self.download(certificate, client=client).status_code, 404)
        self.assertEqual(self.retry(certificate, client=client).status_code, 403)


class IssuedNoticeTests(PdfTestCase):
    def test_issued_notice_sent_once_after_pdf_is_stored(self) -> None:
        told_during_render = []

        def render(page: str) -> bytes:
            told_during_render.extend(self.told())
            return PDF

        self.render_pdf.side_effect = render
        certificate = self.issue_and_render(self.approved(preparer_ids=[self.user.pk]))
        notify_certificate_issued.delay(
            tenant_id=str(self.tenant.id), certificate_id=str(certificate.pk)
        )

        self.assertEqual(told_during_render, [])
        self.assertEqual(self.told(), sorted([self.guardian_user.pk, self.user.pk]))
        for notice in self.notices():
            self.assertNotIn(certificate.verification_code, f"{notice.title}{notice.body}")

    def test_a_requesting_guardian_is_told_once(self) -> None:
        self.issue_and_render(
            self.approved(
                requested_in_portal=True,
                created_by=self.guardian_user.pk,
                preparer_ids=[self.guardian_user.pk],
            )
        )

        self.assertEqual(self.told(), [self.guardian_user.pk])

    def test_a_guardian_who_cannot_open_the_portal_is_not_told(self) -> None:
        self.guardian_of(self.student, has_portal_access=False)
        self.guardian_of(self.another_student())

        self.issue_and_render(self.approved())

        self.assertEqual(self.told(), [self.guardian_user.pk])

    def test_a_failed_render_tells_nobody(self) -> None:
        self.render_pdf.side_effect = OSError

        with self.assertLogs(LOGGER, "ERROR"):
            certificate = self.issue_and_render(self.approved())
        notify_certificate_issued.delay(
            tenant_id=str(self.tenant.id), certificate_id=str(certificate.pk)
        )

        self.assertEqual(self.notices(), [])

    def test_revoke_during_render_sends_no_issued_notice(self) -> None:
        document = self.approved()

        def revoked_meanwhile(page: str) -> bytes:
            self.revoke(self.certificate_of(document).pk)
            return PDF

        self.render_pdf.side_effect = revoked_meanwhile
        certificate = self.issue_and_render(document)

        self.assertEqual(certificate.status, CertificateStatus.REVOKED)
        self.assertIsNotNone(self.file_id_of(certificate))
        self.assertEqual(self.notices(), [])


class DownloadTests(PdfTestCase):
    def test_download_before_render_is_404(self) -> None:
        certificate = self.issued(self.approved())

        self.assertEqual(self.download(certificate).status_code, 404)
        self.assertEqual(self.portal_download(certificate).status_code, 404)
        self.assertIs(self.portal_row(certificate)["can_download"], False)

    def test_the_office_and_the_family_get_a_link_to_the_pdf(self) -> None:
        certificate = self.issue_and_render(self.approved())
        with tenant_context(self.tenant.id):
            file = File.objects.get(pk=self.file_id_of(certificate))

        for response in (self.download(certificate), self.portal_download(certificate)):
            self.assertEqual(response.status_code, 200, response.json())
            self.assertIn(file.storage_key, response.json()["data"]["download_url"])
        self.assertIs(self.portal_row(certificate)["can_download"], True)

    def test_portal_cannot_download_revoked(self) -> None:
        certificate = self.issue_and_render(self.approved())
        self.revoke(certificate.pk)

        self.assertEqual(self.portal_download(certificate).status_code, 404)
        self.assertIs(self.portal_row(certificate)["can_download"], False)
        # The office keeps the record.
        self.assertEqual(self.download(certificate).status_code, 200)

    def test_the_portal_says_a_certificate_was_revoked(self) -> None:
        certificate = self.issue_and_render(self.approved())
        self.assertIs(self.portal_row(certificate)["is_revoked"], False)

        self.revoke(certificate.pk)

        row = self.portal_row(certificate)
        self.assertEqual((row["status"], row["is_revoked"]), (DocumentStatus.ISSUED, True))

    def test_a_guardian_cannot_download_for_another_child(self) -> None:
        certificate = self.issue_and_render(self.approved())
        stranger = self.bearer_client(self.guardian_of(self.another_student()))

        self.assertEqual(self.portal_download(certificate, client=stranger).status_code, 404)
        self.assertEqual(self.download(certificate, client=self.portal).status_code, 403)

    def test_a_class_teacher_downloads_for_their_own_section_only(self) -> None:
        template = self.template()
        teacher, _ = self.class_teacher()
        client = self.bearer_client(teacher)
        mine = self.issue_and_render(self.approved(template))
        other = self.issue_and_render(self.approved(template, student=self.outsider()))

        self.assertEqual(self.download(mine, client=client).status_code, 200)
        self.assertEqual(self.download(other, client=client).status_code, 404)

    def test_a_longer_portal_list_costs_no_more_queries(self) -> None:
        self.downloadable()
        self.listed()  # fills the permission and feature caches

        with CaptureQueriesContext(connection) as one:
            self.assertEqual(len(self.listed()), 1)
        for _ in range(3):
            self.downloadable()
        with CaptureQueriesContext(connection) as several:
            self.assertEqual(len(self.listed()), 4)

        self.assertEqual(len(several), len(one))

    def downloadable(self) -> None:
        with tenant_context(self.tenant.id):
            file = FileFactory(tenant=self.tenant, purpose=CERTIFICATE_PDF.key)
        document = self.document(status=DocumentStatus.ISSUED, file=file)
        with tenant_context(self.tenant.id):
            IssuedCertificateFactory(
                tenant=self.tenant, generated_document=document, student=self.student
            )

    def portal_row(self, certificate: IssuedCertificate) -> dict:
        response = self.portal.get(f"{MY_CERTIFICATES}/{certificate.generated_document_id}")
        self.assertEqual(response.status_code, 200, response.json())
        return response.json()["data"]
