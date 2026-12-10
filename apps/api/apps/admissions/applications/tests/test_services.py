"""Application services: completeness, the submit notifications, and retention (D3, ADR-0042)."""

from __future__ import annotations

import hashlib
from unittest import mock

from apps.admissions import notifications
from apps.admissions.applications import services
from apps.admissions.applications.tests.base import ApplicationsTestCase
from apps.admissions.models import Application, DocumentType, VerificationStatus
from apps.admissions.tests.factories import CampusFactory
from core.notifications.models import DeliveryLog, Notification
from core.tenancy.context import tenant_context

FORM = {
    "fields": [
        {"key": "transport", "label": "Needs transport", "type": "boolean", "required": True},
    ]
}


def submit(application: Application, user) -> services.Submitted:
    """Submit as staff who can read every application of the school."""
    return services.submit_application(
        application=application,
        actor_id=user.pk,
        duplicates_among=Application.objects.alive(),
    )


class CompletenessTests(ApplicationsTestCase):
    def test_is_complete_lists_missing_required_docs(self) -> None:
        self.set_campaign(
            required_documents=[DocumentType.BIRTH_CERTIFICATE, DocumentType.PHOTO],
            form_schema=FORM,
        )
        self.make_document(
            document_type=DocumentType.BIRTH_CERTIFICATE,
            verification_status=VerificationStatus.VERIFIED,
        )
        photo = self.make_document(document_type=DocumentType.PHOTO)
        with tenant_context(self.tenant.id):
            self.application.form_data = {"transport": False}
            self.application.save()

            self.assertEqual(services.is_complete(self.application), (False, ["documents.photo"]))

            photo.verification_status = VerificationStatus.VERIFIED
            photo.save()
            self.assertEqual(services.is_complete(self.application), (True, []))

    def test_a_missing_required_answer_is_listed(self) -> None:
        self.set_campaign(form_schema=FORM)

        with tenant_context(self.tenant.id):
            complete, missing = services.is_complete(self.application)

        self.assertFalse(complete)
        self.assertEqual(missing, ["form_data.transport"])

    def test_a_rejected_or_deleted_document_does_not_count(self) -> None:
        from django.utils import timezone

        self.set_campaign(required_documents=[DocumentType.BIRTH_CERTIFICATE])
        self.make_document(
            verification_status=VerificationStatus.REJECTED, rejection_reason="Blurred."
        )
        self.make_document(
            verification_status=VerificationStatus.VERIFIED, deleted_at=timezone.now()
        )

        with tenant_context(self.tenant.id):
            self.assertEqual(
                services.is_complete(self.application), (False, ["documents.birth_certificate"])
            )


class SubmitNotificationTests(ApplicationsTestCase):
    """D3: the applicant and staff get separate triggers, and neither carries a token."""

    def setUp(self) -> None:
        super().setUp()
        self.staff = self.make_staff("admission_staff")
        with tenant_context(self.tenant.id):
            self.application.guardian_email = "parent@example.com"
            self.application.save()
            self.raw_token = services.issue_public_token(self.application)
        self.token_hash = hashlib.sha256(self.raw_token.encode()).hexdigest()

    def _submit(self) -> mock.MagicMock:
        with (
            mock.patch.object(notifications, "notify", wraps=notifications.notify) as spy,
            self.captureOnCommitCallbacks(execute=True),
            tenant_context(self.tenant.id),
        ):
            submit(self.application, self.user)
        return spy

    def _calls(self, spy: mock.MagicMock, event_key: str) -> list:
        return [call for call in spy.call_args_list if call.args[0] == event_key]

    def _assert_no_token(self, context: dict) -> None:
        for key, value in context.items():
            self.assertNotIn("token", key)
            self.assertNotIn(self.raw_token, str(value))
            self.assertNotIn(self.token_hash, str(value))

    def _stored_text(self, event_key: str) -> str:
        with tenant_context(self.tenant.id):
            rows = Notification.objects.filter(event_key=event_key, source_id=self.application.pk)
            logs = DeliveryLog.objects.filter(notification__in=rows)
            parts = [f"{n.title} {n.body} {n.data}" for n in rows]
            parts += [f"{log.subject} {log.body}" for log in logs]
        return " ".join(parts)

    def test_submitted_email_context_has_no_token(self) -> None:
        spy = self._submit()

        (call,) = self._calls(spy, "admissions.application-submitted")
        self._assert_no_token(call.kwargs["context"])
        (recipient,) = call.kwargs["recipients"]
        self.assertEqual(recipient.email, "parent@example.com")
        self.assertIsNone(recipient.user_id)
        self.assertEqual(call.kwargs["source_type"], "application")
        self.assertEqual(call.kwargs["source_id"], self.application.pk)
        stored = self._stored_text("admissions.application-submitted")
        self.assertTrue(stored.strip())
        self.assertNotIn(self.raw_token, stored)
        self.assertNotIn(self.token_hash, stored)

    def test_staff_received_notification_has_no_token(self) -> None:
        spy = self._submit()

        (call,) = self._calls(spy, "admissions.application-received")
        self._assert_no_token(call.kwargs["context"])
        self.assertEqual({r.user_id for r in call.kwargs["recipients"]}, {self.staff.pk})
        self.assertTrue(all(r.email is None for r in call.kwargs["recipients"]))
        stored = self._stored_text("admissions.application-received")
        self.assertTrue(stored.strip())
        self.assertNotIn(self.raw_token, stored)
        self.assertNotIn(self.token_hash, stored)

    def test_received_goes_only_to_staff_who_reach_the_applications_campus(self) -> None:
        with tenant_context(self.tenant.id):
            campus_b = CampusFactory(tenant=self.tenant)
            self.application.campus = self.campus
            self.application.save()
        on_a = self.make_staff("admission_staff", campus=self.campus)
        self.make_staff("admission_staff", campus=campus_b)

        spy = self._submit()

        (call,) = self._calls(spy, "admissions.application-received")
        self.assertEqual({r.user_id for r in call.kwargs["recipients"]}, {self.staff.pk, on_a.pk})

    def test_nothing_is_sent_before_commit(self) -> None:
        with (
            mock.patch.object(notifications, "notify") as spy,
            self.captureOnCommitCallbacks(execute=False),
            tenant_context(self.tenant.id),
        ):
            submit(self.application, self.user)
            spy.assert_not_called()

    def test_an_applicant_without_email_gets_nothing_but_staff_still_do(self) -> None:
        with tenant_context(self.tenant.id):
            self.application.guardian_email = ""
            self.application.save()

        spy = self._submit()

        self.assertEqual(self._calls(spy, "admissions.application-submitted"), [])
        self.assertEqual(len(self._calls(spy, "admissions.application-received")), 1)


class SoftDeleteRetentionTests(ApplicationsTestCase):
    """ADR-0042 §8: an applicant's notifications live as long as the application."""

    def test_soft_delete_application_soft_deletes_its_applicant_notifications(self) -> None:
        self.make_staff("admission_staff")
        other = self.make_application(guardian_email="other@example.com")
        with tenant_context(self.tenant.id):
            self.application.guardian_email = "parent@example.com"
            self.application.save()
        for application in (self.application, other):
            with self.captureOnCommitCallbacks(execute=True), tenant_context(self.tenant.id):
                submit(application, self.user)

        with tenant_context(self.tenant.id):
            own = Notification.objects.filter(
                source_type="application", source_id=self.application.pk
            )
            self.assertTrue(own.filter(recipient_email__isnull=False).exists())
            self.assertTrue(own.filter(user_id__isnull=False).exists())

            services.soft_delete_application(application=self.application, actor_id=self.user.pk)

            alive = own.filter(deleted_at__isnull=True)
            self.assertFalse(alive.filter(recipient_email__isnull=False).exists())
            self.assertTrue(alive.filter(user_id__isnull=False).exists())
            others = Notification.objects.filter(
                source_id=other.pk, recipient_email__isnull=False, deleted_at__isnull=True
            )
            self.assertTrue(others.exists())
            self.assertIsNotNone(Application.objects.get(pk=self.application.pk).deleted_at)


class DocumentRejectionRetentionTests(ApplicationsTestCase):
    """A rejection notice is stamped with its document; soft-deleting the application takes it."""

    def test_soft_delete_takes_the_rejection_notices_of_its_documents(self) -> None:
        with tenant_context(self.tenant.id):
            self.application.guardian_email = "parent@example.com"
            self.application.save()
        document = self.make_document(
            verification_status=VerificationStatus.REJECTED, rejection_reason="Blurred."
        )
        with tenant_context(self.tenant.id):
            notifications.notify_document_rejected(document)
            live = Notification.objects.filter(
                source_type="application_document", source_id=document.pk, deleted_at__isnull=True
            )
            self.assertTrue(live.exists())
            services.soft_delete_application(application=self.application, actor_id=self.user.pk)
            self.assertFalse(live.exists())
