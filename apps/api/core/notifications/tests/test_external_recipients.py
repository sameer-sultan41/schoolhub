"""`notify()` to an external recipient: an email address with no user account (ADR-0042).

An applicant has no `users` row, so the row stores `recipient_email` instead of
`user_id`, delivers on email only, and must never reach anyone's inbox.
"""

from __future__ import annotations

from unittest import mock

from django.db import IntegrityError, transaction
from rest_framework import status
from rest_framework.test import APIClient

from apps.school_organization.tests.factories import authenticate, grant
from core.notifications import services as notify_services
from core.notifications import tasks as tasks_module
from core.notifications import templates as templates_module
from core.notifications.adapters import ProviderReceipt, RenderedMessage
from core.notifications.models import (
    DeliveryLog,
    DeliveryStatus,
    Notification,
    NotificationChannel,
)
from core.notifications.services import Recipient, notify, own_notifications
from core.notifications.templates import NotificationTemplate
from core.notifications.tests.test_notify import EVENT, VARIABLES, NotifyTestCase
from core.tenancy.context import tenant_context

APPLICANT = "applicant@example.test"
INBOX_URL = "/api/v1/notifications"


class RecordingAdapter:
    """Stands in for the email adapter and keeps every message it was given."""

    def __init__(self) -> None:
        self.sent: list[RenderedMessage] = []

    def send(self, message: RenderedMessage) -> ProviderReceipt:
        self.sent.append(message)
        return ProviderReceipt(provider="recording")


class ExternalRecipientTestCase(NotifyTestCase):
    channels = {NotificationChannel.IN_APP, NotificationChannel.EMAIL}
    client_class = APIClient

    def notify_to(self, recipients: list[Recipient], *, deliver: bool = False):
        with self.captureOnCommitCallbacks(execute=deliver), tenant_context(self.tenant.id):
            return notify(
                EVENT,
                tenant_id=self.tenant.pk,
                recipients=recipients,
                context={"name": "Ayesha"},
            )

    def delivery(self, notification: Notification, channel: str) -> DeliveryLog:
        with tenant_context(self.tenant.id):
            return DeliveryLog.objects.get(notification=notification, channel=channel)


class ExternalDeliveryTests(ExternalRecipientTestCase):
    def test_external_recipient_gets_email_delivery_log(self) -> None:
        adapter = RecordingAdapter()
        with mock.patch.object(tasks_module, "get_adapter", return_value=adapter):
            created = self.notify_to([Recipient(email=APPLICANT)], deliver=True)

        with tenant_context(self.tenant.id):
            row = Notification.objects.get(pk=created[0].pk)
        self.assertIsNone(row.user_id)
        self.assertEqual(row.recipient_email, APPLICANT)

        email = self.delivery(row, NotificationChannel.EMAIL)
        self.assertEqual(email.recipient_address, "a********@example.test")
        self.assertEqual(email.status, DeliveryStatus.SENT)
        # The task got only ids; the full address came from the row, not the payload.
        self.assertEqual(
            [(m.channel, m.recipient_address) for m in adapter.sent],
            [(NotificationChannel.EMAIL, APPLICANT)],
        )

    def test_external_recipient_skips_in_app_and_preferences(self) -> None:
        calls: list[list] = []

        def disable_everyone(user_ids, category, channel, tenant_id):
            calls.append(list(user_ids))
            return dict.fromkeys(user_ids, False)

        notify_services.set_preference_resolver(disable_everyone)

        external_only = self.notify_to([Recipient(email=APPLICANT)])
        self.assertEqual(calls, [], "an external-only send must not consult preferences")

        mixed = self.notify_to([Recipient(user_id=self.user.pk), Recipient(email=APPLICANT)])
        self.assertEqual(calls, [[self.user.pk]], "only user recipients reach the resolver")

        for notification in (external_only[0], mixed[1]):
            in_app = self.delivery(notification, NotificationChannel.IN_APP)
            self.assertEqual(in_app.status, DeliveryStatus.SKIPPED)
            self.assertEqual(in_app.error_message, "External recipient has no in_app channel.")
            # Transactional: the user's opt-out never applies to an applicant's email.
            email = self.delivery(notification, NotificationChannel.EMAIL)
            self.assertEqual(email.status, DeliveryStatus.QUEUED)

        user_email = self.delivery(mixed[0], NotificationChannel.EMAIL)
        self.assertEqual(user_email.status, DeliveryStatus.SKIPPED)
        self.assertEqual(user_email.error_message, "Disabled by user preference.")

    def test_school_override_template_used_for_external(self) -> None:
        override = NotificationTemplate(
            code=EVENT,
            channel=NotificationChannel.EMAIL,
            subject="School subject for {{ name }}",
            body="School body for {{ name }}",
            variables=VARIABLES,
        )

        def resolver(code, channel, locale, tenant_id):
            if channel == NotificationChannel.EMAIL and tenant_id == self.tenant.pk:
                return override
            return None

        templates_module.set_override_resolver(resolver)
        adapter = RecordingAdapter()
        with mock.patch.object(tasks_module, "get_adapter", return_value=adapter):
            created = self.notify_to([Recipient(email=APPLICANT)], deliver=True)

        email = self.delivery(created[0], NotificationChannel.EMAIL)
        self.assertEqual(email.subject, "School subject for Ayesha")
        self.assertEqual(email.body, "School body for Ayesha")
        self.assertEqual(
            [(m.subject, m.body) for m in adapter.sent],
            [("School subject for Ayesha", "School body for Ayesha")],
        )


class ExternalRowsAreInvisibleTests(ExternalRecipientTestCase):
    def test_external_rows_never_in_any_users_inbox(self) -> None:
        external = self.notify_to([Recipient(email=APPLICANT)])[0]
        own = self.notify_to([Recipient(user_id=self.user.pk)])[0]
        authenticate(self.client, self.user)
        grant(self.user, "platform.notification.view")

        listed = self.client.get(INBOX_URL)
        self.assertEqual(listed.status_code, status.HTTP_200_OK, listed.json())
        self.assertEqual([row["id"] for row in listed.json()["data"]], [str(own.pk)])

        detail = self.client.get(f"{INBOX_URL}/{external.pk}")
        self.assertEqual(detail.status_code, status.HTTP_404_NOT_FOUND)

        unread = self.client.get(f"{INBOX_URL}:unread-count")
        self.assertEqual(unread.json()["data"], {"unread": 1})

        marked = self.client.post(f"{INBOX_URL}:mark-all-read", {}, format="json")
        self.assertEqual(marked.json()["data"], {"marked": 1})
        with tenant_context(self.tenant.id):
            external.refresh_from_db()
            self.assertIsNone(external.read_at)
            self.assertFalse(own_notifications(self.user).filter(pk=external.pk).exists())


class RecipientShapeTests(ExternalRecipientTestCase):
    def test_recipient_requires_exactly_one_target(self) -> None:
        for kwargs in ({}, {"user_id": self.user.pk, "email": APPLICANT}, {"email": ""}):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                Recipient(**kwargs)

        self.assertEqual(Recipient(user_id=self.user.pk).user_id, self.user.pk)
        self.assertEqual(Recipient(email=APPLICANT).email, APPLICANT)
        # Stored as NULL, or the user's row would carry "" and fail the CHECK.
        self.assertIsNone(Recipient(user_id=self.user.pk, email="").email)

    def test_recipient_email_is_stripped(self) -> None:
        self.assertEqual(Recipient(email=f"  {APPLICANT}\n").email, APPLICANT)
        with self.assertRaises(ValueError):
            Recipient(email="   ")

    def test_recipient_rejects_malformed_email(self) -> None:
        for address in ("not-an-address", "a@", "@example.test", "a b@example.test"):
            with self.subTest(address=address), self.assertRaises(ValueError):
                Recipient(email=address)

    def test_recipient_rejects_overlong_email(self) -> None:
        # 255 characters: one over `notifications.recipient_email`'s varchar(254), which
        # would otherwise fail at bulk_create and roll back every recipient's row.
        overlong = f"{'a' * 64}@{'b' * 63}.{'c' * 63}.{'d' * 57}.test"
        self.assertEqual(len(overlong), 255)
        with self.assertRaises(ValueError):
            Recipient(email=overlong)

    def test_db_check_rejects_row_with_neither_and_with_both(self) -> None:
        cases = {
            "neither": {"user_id": None, "recipient_email": None},
            "both": {"user_id": self.user.pk, "recipient_email": APPLICANT},
        }
        for label, target in cases.items():
            with (
                self.subTest(label),
                self.assertRaises(IntegrityError),
                transaction.atomic(),
                tenant_context(self.tenant.id),
            ):
                Notification.objects.create(
                    tenant_id=self.tenant.pk, event_key=EVENT, title="T", body="B", **target
                )
