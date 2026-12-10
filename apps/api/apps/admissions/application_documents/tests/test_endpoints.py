"""Application documents — attach, verify, reject (module doc §7.2, §11, §12, §16).

URLs are literal strings: the URL is the contract.
"""

from __future__ import annotations

from rest_framework import status

from apps.admissions.applications.tests.base import DOCUMENTS_URL as URL
from apps.admissions.applications.tests.base import ApplicationsTestCase
from apps.admissions.models import (
    ApplicationDocument,
    ApplicationStatus,
    DocumentType,
    VerificationStatus,
)
from apps.admissions.tasks import notify_document_rejected
from apps.admissions.tests.factories import CampusFactory, UserFactory, authenticate, grant
from core.files.models import FileStatus
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VERIFY = "admissions.application-document.verify"
VIEW = "admissions.application.view"


class DocumentTestCase(ApplicationsTestCase):
    def attach_body(self, **overrides) -> dict:
        body = {
            "application_id": str(self.application.pk),
            "document_type": DocumentType.BIRTH_CERTIFICATE,
            "file_id": str(self.make_file().pk),
        }
        body.update(overrides)
        return body


class AttachDocumentTests(DocumentTestCase):
    def test_attaching_needs_the_verify_key(self) -> None:
        self.allow(VIEW)
        self.assertEqual(
            self.client.post(URL, self.attach_body(), format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

        self.allow(VERIFY)
        response = self.client.post(URL, self.attach_body(), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual(data["verification_status"], VerificationStatus.PENDING)
        self.assertEqual(data["application_id"], str(self.application.pk))

    def test_a_file_that_is_not_ready_or_for_another_purpose_is_refused(self) -> None:
        self.allow(VIEW, VERIFY)
        pending = self.make_file(status=FileStatus.PENDING)
        student_file = self.make_file(purpose="student.document")

        for file in (pending, student_file):
            with self.subTest(file=file.purpose, status=file.status):
                response = self.client.post(
                    URL, self.attach_body(file_id=str(file.pk)), format="json"
                )
                self.assertIn(response.status_code, (400, 422))
                self.assertIn("file_id", self.error_fields(response))

    def test_a_file_already_attached_is_refused(self) -> None:
        self.allow(VIEW, VERIFY)
        document = self.make_document()

        response = self.client.post(
            URL, self.attach_body(file_id=str(document.file_id)), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("file_id", self.error_fields(response))

    def test_an_other_document_needs_a_title(self) -> None:
        self.allow(VIEW, VERIFY)

        refused = self.client.post(
            URL, self.attach_body(document_type=DocumentType.OTHER), format="json"
        )
        created = self.client.post(
            URL,
            self.attach_body(document_type=DocumentType.OTHER, title="Vaccination card"),
            format="json",
        )

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("title", self.error_fields(refused))
        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())
        self.assertEqual(created.json()["data"]["title"], "Vaccination card")

    def test_a_closed_application_takes_no_document(self) -> None:
        self.allow(VIEW, VERIFY)
        withdrawn = self.make_application(status=ApplicationStatus.WITHDRAWN)

        response = self.client.post(
            URL, self.attach_body(application_id=str(withdrawn.pk)), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_an_application_outside_the_callers_campus_scope_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        scoped = UserFactory(tenant=self.tenant)
        grant(scoped, VIEW, VERIFY, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, scoped)
        foreign_campus = self.make_application(campus=elsewhere)
        own_campus = self.make_application(campus=self.campus)

        refused = self.client.post(
            URL, self.attach_body(application_id=str(foreign_campus.pk)), format="json"
        )
        accepted = self.client.post(
            URL, self.attach_body(application_id=str(own_campus.pk)), format="json"
        )

        self.assertEqual(refused.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(accepted.status_code, status.HTTP_201_CREATED, accepted.json())

    def test_a_file_on_another_campus_applicant_is_404_not_already_attached(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        foreign_document = self.make_document(self.make_application(campus=elsewhere))
        own_document = self.make_document(self.make_application(campus=self.campus))
        scoped = UserFactory(tenant=self.tenant)
        grant(scoped, VIEW, VERIFY, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, scoped)
        target = self.make_application(campus=self.campus)

        hidden = self.client.post(
            URL,
            self.attach_body(application_id=str(target.pk), file_id=str(foreign_document.file_id)),
            format="json",
        )
        visible = self.client.post(
            URL,
            self.attach_body(application_id=str(target.pk), file_id=str(own_document.file_id)),
            format="json",
        )

        self.assertEqual(hidden.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(visible.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("file_id", self.error_fields(visible))


class VerifyRejectTests(DocumentTestCase):
    def test_reject_requires_reason_and_notifies_applicant_email(self) -> None:
        self.allow(VIEW, VERIFY)
        with tenant_context(self.tenant.id):
            self.application.guardian_email = "parent@example.com"
            self.application.save()
        document = self.make_document()

        refused = self.client.post(f"{URL}/{document.pk}:reject", {}, format="json")
        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("reason", self.error_fields(refused))

        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                f"{URL}/{document.pk}:reject", {"reason": "The scan is blurred."}, format="json"
            )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        document = self.reload(document)
        self.assertEqual(document.verification_status, VerificationStatus.REJECTED)
        self.assertEqual(document.rejection_reason, "The scan is blurred.")
        self.assertEqual(document.verified_by, self.user.pk)
        with tenant_context(self.tenant.id):
            (row,) = Notification.objects.filter(event_key="admissions.document-rejected")
        self.assertEqual(row.recipient_email, "parent@example.com")
        self.assertIsNone(row.user_id)
        self.assertEqual(row.source_type, "application_document")
        self.assertEqual(row.source_id, document.pk)
        self.assertIn("The scan is blurred.", row.body)

    def test_rejecting_without_an_applicant_email_still_rejects(self) -> None:
        self.allow(VIEW, VERIFY)
        document = self.make_document()

        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                f"{URL}/{document.pk}:reject", {"reason": "Wrong child."}, format="json"
            )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        with tenant_context(self.tenant.id):
            self.assertFalse(
                Notification.objects.filter(event_key="admissions.document-rejected").exists()
            )

    def test_rejecting_under_review_moves_the_application_to_documents_pending(self) -> None:
        self.allow(VIEW, VERIFY)
        self.set_campaign(required_documents=[DocumentType.BIRTH_CERTIFICATE])
        application = self.make_application(status=ApplicationStatus.UNDER_REVIEW)
        document = self.make_document(application)

        self.client.post(f"{URL}/{document.pk}:reject", {"reason": "Blurred."}, format="json")

        self.assertEqual(self.reload(application).status, ApplicationStatus.DOCUMENTS_PENDING)

    def test_rejecting_an_extra_document_leaves_a_complete_application_in_review(self) -> None:
        self.allow(VIEW, VERIFY)
        self.set_campaign(required_documents=[DocumentType.BIRTH_CERTIFICATE])
        application = self.make_application(status=ApplicationStatus.UNDER_REVIEW)
        self.make_document(application, verification_status=VerificationStatus.VERIFIED)
        extra = self.make_document(application, document_type=DocumentType.OTHER, title="Note")

        response = self.client.post(
            f"{URL}/{extra.pk}:reject", {"reason": "Not needed."}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(application).status, ApplicationStatus.UNDER_REVIEW)

    def test_a_redelivered_rejection_task_notifies_once(self) -> None:
        with tenant_context(self.tenant.id):
            self.application.guardian_email = "parent@example.com"
            self.application.save()
        document = self.make_document(
            verification_status=VerificationStatus.REJECTED, rejection_reason="Blurred."
        )

        for _ in range(2):
            notify_document_rejected.delay(
                tenant_id=str(self.tenant.id), document_id=str(document.pk)
            )

        with tenant_context(self.tenant.id):
            sent = Notification.objects.filter(event_key="admissions.document-rejected").count()
        self.assertEqual(sent, 1)

    def test_verifying_the_last_required_document_returns_to_under_review(self) -> None:
        self.allow(VIEW, VERIFY)
        self.set_campaign(required_documents=[DocumentType.BIRTH_CERTIFICATE, DocumentType.PHOTO])
        application = self.make_application(status=ApplicationStatus.DOCUMENTS_PENDING)
        certificate = self.make_document(application)
        photo = self.make_document(application, document_type=DocumentType.PHOTO)

        first = self.client.post(f"{URL}/{certificate.pk}:verify", format="json")
        self.assertEqual(first.status_code, status.HTTP_200_OK, first.json())
        self.assertEqual(self.reload(application).status, ApplicationStatus.DOCUMENTS_PENDING)

        self.client.post(f"{URL}/{photo.pk}:verify", format="json")
        self.assertEqual(self.reload(application).status, ApplicationStatus.UNDER_REVIEW)
        photo = self.reload(photo)
        self.assertEqual(photo.verified_by, self.user.pk)
        self.assertIsNotNone(photo.verified_at)

    def test_only_a_pending_document_can_be_verified_or_rejected(self) -> None:
        self.allow(VIEW, VERIFY)
        document = self.make_document(
            verification_status=VerificationStatus.REJECTED, rejection_reason="Blurred."
        )

        verify = self.client.post(f"{URL}/{document.pk}:verify", format="json")
        reject = self.client.post(f"{URL}/{document.pk}:reject", {"reason": "x"}, format="json")

        self.assertEqual(verify.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(reject.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_verify_and_reject_need_the_verify_key(self) -> None:
        self.allow(VIEW)
        document = self.make_document()

        for verb in ("verify", "reject"):
            with self.subTest(verb=verb):
                response = self.client.post(
                    f"{URL}/{document.pk}:{verb}", {"reason": "x"}, format="json"
                )
                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)


class DocumentListTests(DocumentTestCase):
    def test_the_list_filters_by_application_and_reads_under_the_application_key(self) -> None:
        self.allow(VIEW)
        own = self.make_document()
        self.make_document(self.make_application())

        response = self.client.get(URL, {"application": str(self.application.pk)})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual([row["id"] for row in response.json()["data"]], [str(own.pk)])

    def test_patch_put_and_delete_are_not_routed(self) -> None:
        self.allow_everything()
        document = self.make_document()
        url = f"{URL}/{document.pk}"

        self.assertEqual(self.client.patch(url, {}, format="json").status_code, 405)
        self.assertEqual(self.client.put(url, {}, format="json").status_code, 405)
        self.assertEqual(self.client.delete(url).status_code, 405)
        with tenant_context(self.tenant.id):
            self.assertTrue(ApplicationDocument.objects.filter(pk=document.pk).exists())


class DocumentDownloadTests(DocumentTestCase):
    def test_download_signs_a_link_under_the_read_key_and_is_not_cached(self) -> None:
        document = self.make_document()
        url = f"{URL}/{document.pk}:download"
        self.assertEqual(self.client.post(url).status_code, status.HTTP_403_FORBIDDEN)

        self.allow(VIEW)
        response = self.client.post(url)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertTrue(response.json()["data"]["download_url"])
        self.assertEqual(response["Cache-Control"], "no-store")

    def test_a_document_on_another_campus_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        foreign = self.make_document(self.make_application(campus=elsewhere))
        own = self.make_document(self.make_application(campus=self.campus))
        scoped = UserFactory(tenant=self.tenant)
        grant(scoped, VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, scoped)

        hidden = self.client.post(f"{URL}/{foreign.pk}:download")
        visible = self.client.post(f"{URL}/{own.pk}:download")

        self.assertEqual(hidden.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(visible.status_code, status.HTTP_200_OK, visible.json())

    def test_a_file_that_is_not_ready_is_404(self) -> None:
        self.allow(VIEW)
        document = self.make_document(file=self.make_file(status=FileStatus.PENDING))

        response = self.client.post(f"{URL}/{document.pk}:download")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
