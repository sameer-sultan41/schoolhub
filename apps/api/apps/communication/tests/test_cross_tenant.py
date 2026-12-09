"""Cross-tenant access on every communication endpoint this PR ships.

AGENTS.md invariant 2: a tenant-A caller reaching for a tenant-B resource gets
**404, never 403** — matching every other module's own test file of this name.
"""

from __future__ import annotations

import uuid

from rest_framework import status

from apps.communication import uploads
from apps.communication.models import (
    Announcement,
    AudienceType,
    Message,
    MessageThread,
    Notice,
    ThreadStatus,
    ThreadType,
)
from apps.communication.tests.base import CommunicationAPITestCase
from apps.communication.tests.factories import (
    AnnouncementFactory,
    CampusFactory,
    ClassFactory,
    MessageFactory,
    MessageThreadFactory,
    NoticeFactory,
    NotificationTemplateOverrideFactory,
    SectionFactory,
    StudentFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from core.files.tests.factories import FileFactory
from core.jobs.models import BackgroundJob
from core.notifications.models import DeliveryLog, Notification, NotificationChannel
from core.notifications.templates import registry as platform_templates
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

CODE = "communication-cross-tenant-test.event"


class CommunicationCrossTenantTests(CommunicationAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self._saved_templates = platform_templates._templates.copy()
        platform_templates.register(
            CODE, channel=NotificationChannel.IN_APP, subject="Hi", body="Body", variables=set()
        )
        self.other_tenant = TenantFactory()
        with tenant_context(self.other_tenant.id):
            self.other_override = NotificationTemplateOverrideFactory(
                tenant=self.other_tenant, code=CODE, channel=NotificationChannel.IN_APP
            )
            other_notification = Notification.objects.create(
                tenant_id=self.other_tenant.pk,
                user_id=uuid.uuid4(),
                event_key=CODE,
                title="Hi",
                body="Body",
            )
            self.other_delivery_log = DeliveryLog.objects.create(
                tenant_id=self.other_tenant.pk,
                notification=other_notification,
                channel=NotificationChannel.IN_APP,
                recipient_address="x",
            )
            self.other_announcement = AnnouncementFactory(tenant=self.other_tenant)
            self.other_notice = NoticeFactory(tenant=self.other_tenant)
            self.other_user = UserFactory(tenant=self.other_tenant, first_name="Foreign")
            grant(self.other_user, "communication.thread.view")
            self.other_student = StudentFactory(
                tenant=self.other_tenant, campus=CampusFactory(tenant=self.other_tenant)
            )
            # Lists *this* tenant's caller as a participant: only tenancy, not
            # membership, can keep it out of their inbox.
            self.other_thread = MessageThreadFactory(
                tenant=self.other_tenant,
                participant_user_ids=[str(self.user.pk), str(self.other_user.pk)],
            )
            self.other_closed_thread = MessageThreadFactory(
                tenant=self.other_tenant,
                participant_user_ids=[str(self.user.pk), str(self.other_user.pk)],
                status=ThreadStatus.CLOSED,
            )

    def tearDown(self) -> None:
        platform_templates._templates = self._saved_templates
        super().tearDown()

    def test_reading_another_tenants_template_override_is_404(self) -> None:
        response = self.client.get(f"/api/v1/notification-templates/{self.other_override.pk}")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_previewing_another_tenants_template_override_is_404(self) -> None:
        response = self.client.post(
            f"/api/v1/notification-templates/{self.other_override.pk}:preview"
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_patching_another_tenants_template_override_is_404(self) -> None:
        response = self.client.patch(
            f"/api/v1/notification-templates/{self.other_override.pk}",
            {"body": "Hijacked"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_reading_another_tenants_delivery_log_is_404(self) -> None:
        response = self.client.get(f"/api/v1/delivery-logs/{self.other_delivery_log.pk}")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_reading_another_tenants_announcement_is_404(self) -> None:
        response = self.client.get(f"/api/v1/announcements/{self.other_announcement.pk}")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_publishing_another_tenants_announcement_is_404(self) -> None:
        response = self.client.post(f"/api/v1/announcements/{self.other_announcement.pk}:publish")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_reading_another_tenants_notice_is_404(self) -> None:
        response = self.client.get(f"/api/v1/notices/{self.other_notice.pk}")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_submitting_another_tenants_notice_is_404(self) -> None:
        response = self.client.post(f"/api/v1/notices/{self.other_notice.pk}:submit")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_publishing_another_tenants_notice_is_404(self) -> None:
        response = self.client.post(f"/api/v1/notices/{self.other_notice.pk}:publish")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_acknowledging_another_tenants_notice_is_404(self) -> None:
        response = self.client.post(f"/api/v1/notices/{self.other_notice.pk}:acknowledge")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_downloading_another_tenants_notice_is_404(self) -> None:
        response = self.client.get(f"/api/v1/notices/{self.other_notice.pk}/download")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_listing_threads_never_shows_another_tenants_thread(self) -> None:
        response = self.client.get("/api/v1/message-threads")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["data"], [])

    def test_reading_another_tenants_thread_is_404(self) -> None:
        response = self.client.get(f"/api/v1/message-threads/{self.other_thread.pk}")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_closing_another_tenants_thread_is_404(self) -> None:
        response = self.client.post(f"/api/v1/message-threads/{self.other_thread.pk}:close")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_reopening_another_tenants_thread_is_404(self) -> None:
        response = self.client.post(f"/api/v1/message-threads/{self.other_closed_thread.pk}:reopen")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_listing_another_tenants_thread_messages_is_404(self) -> None:
        response = self.client.get(f"/api/v1/message-threads/{self.other_thread.pk}/messages")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_posting_into_another_tenants_thread_is_404(self) -> None:
        response = self.client.post(
            f"/api/v1/message-threads/{self.other_thread.pk}/messages",
            {"body": "Hello."},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.other_tenant.id):
            self.assertFalse(Message.objects.filter(thread=self.other_thread).exists())

    def test_attaching_another_tenants_file_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            colleague = UserFactory(tenant=self.tenant)
            mine = MessageThreadFactory(
                tenant=self.tenant,
                participant_user_ids=[str(self.user.pk), str(colleague.pk)],
            )
        with tenant_context(self.other_tenant.id):
            foreign_file = FileFactory(
                tenant=self.other_tenant, purpose=uploads.THREAD_ATTACHMENT.key
            )

        response = self.client.post(
            f"/api/v1/message-threads/{mine.pk}/messages",
            {"body": "Hello.", "attachments": [str(foreign_file.pk)]},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.tenant.id):
            self.assertFalse(Message.objects.filter(thread=mine).exists())

    def test_downloading_another_tenants_thread_attachment_is_404(self) -> None:
        with tenant_context(self.other_tenant.id):
            foreign_file = FileFactory(
                tenant=self.other_tenant, purpose=uploads.THREAD_ATTACHMENT.key
            )
            MessageFactory(
                thread=self.other_thread,
                sender_id=self.other_user.pk,
                attachments=[str(foreign_file.pk)],
            )
        tail = f"{self.other_thread.pk}/attachments/{foreign_file.pk}:download"

        for url in (
            f"/api/v1/message-threads/{tail}",
            f"/api/v1/message-thread-oversight/{tail}",
        ):
            with self.subTest(url=url):
                response = self.client.post(url)
                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_another_tenants_file_id_on_own_thread_is_404(self) -> None:
        """Even were a foreign id on one of the caller's messages, RLS hides the file."""
        with tenant_context(self.other_tenant.id):
            foreign_file = FileFactory(
                tenant=self.other_tenant, purpose=uploads.THREAD_ATTACHMENT.key
            )
        with tenant_context(self.tenant.id):
            colleague = UserFactory(tenant=self.tenant)
            mine = MessageThreadFactory(
                tenant=self.tenant,
                participant_user_ids=[str(self.user.pk), str(colleague.pk)],
            )
            MessageFactory(thread=mine, sender_id=colleague.pk, attachments=[str(foreign_file.pk)])

        response = self.client.post(
            f"/api/v1/message-threads/{mine.pk}/attachments/{foreign_file.pk}:download"
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_marking_another_tenants_thread_read_is_404(self) -> None:
        response = self.client.post(f"/api/v1/message-threads/{self.other_thread.pk}:mark-read")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_oversight_retrieve_of_another_tenants_thread_is_404(self) -> None:
        response = self.client.get(f"/api/v1/message-thread-oversight/{self.other_thread.pk}")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_oversight_messages_of_another_tenants_thread_is_404(self) -> None:
        response = self.client.get(
            f"/api/v1/message-thread-oversight/{self.other_thread.pk}/messages"
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_recipients_never_lists_another_tenants_user(self) -> None:
        response = self.client.get("/api/v1/message-threads/recipients", {"search": "Foreign"})

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["data"], [])

    def test_starting_a_thread_about_another_tenants_student_is_404(self) -> None:
        response = self.client.post(
            "/api/v1/message-threads",
            {
                "subject": "Hello",
                "thread_type": ThreadType.GUARDIAN_SCHOOL,
                "student_id": str(self.other_student.pk),
                "body": "Hi.",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.tenant.id):
            self.assertFalse(MessageThread.objects.exists())

    def test_starting_a_thread_with_another_tenants_user_is_404(self) -> None:
        response = self.client.post(
            "/api/v1/message-threads",
            {
                "subject": "Hello",
                "thread_type": ThreadType.INTERNAL,
                "participant_user_ids": [str(self.other_user.pk)],
                "body": "Hi.",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.tenant.id):
            self.assertFalse(MessageThread.objects.exists())

    def test_previewing_a_broadcast_to_another_tenants_targets_is_404(self) -> None:
        for audience_filter in (
            {"user_ids": [str(self.other_user.pk)]},
            {"campus_ids": [str(self.other_student.campus_id)]},
        ):
            with self.subTest(audience_filter=audience_filter):
                response = self.client.post(
                    "/api/v1/broadcasts:preview",
                    {
                        "audience_type": AudienceType.CUSTOM,
                        "audience_filter": audience_filter,
                        "message": "Hi.",
                    },
                    format="json",
                )

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_sending_a_broadcast_to_another_tenants_targets_is_404(self) -> None:
        response = self.client.post(
            "/api/v1/broadcasts:emergency",
            {
                "audience_type": AudienceType.ALL,
                "campus_id": str(self.other_student.campus_id),
                "message": "Hi.",
                "confirm_recipient_count": 1,
                "audience_digest": "0" * 64,
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.tenant.id):
            self.assertFalse(BackgroundJob.objects.exists())

    def test_the_broadcast_scope_lists_only_the_callers_own_campuses(self) -> None:
        """Another tenant's campus-scoped sender never shows up in this caller's answer."""
        with tenant_context(self.other_tenant.id):
            grant(
                self.other_user,
                "communication.broadcast.send",
                scope=RecordScope.CAMPUS,
                scope_ref=self.other_student.campus_id,
            )
        with tenant_context(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
            sender = UserFactory(tenant=self.tenant)
            grant(
                sender,
                "communication.broadcast.send",
                scope=RecordScope.CAMPUS,
                scope_ref=campus.pk,
            )
        authenticate(self.client, sender)

        response = self.client.get("/api/v1/broadcasts:scope")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"], {"campus_ids": [str(campus.pk)]})


class AudienceTargetCrossTenantTests(CommunicationAPITestCase):
    """Announcement and notice audiences name only the caller's own tenant rows (§11: 404)."""

    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.own_campus = CampusFactory(tenant=self.tenant)
            self.own_class = ClassFactory(tenant=self.tenant)
        other_tenant = TenantFactory()
        with tenant_context(other_tenant.id):
            self.foreign_campus = CampusFactory(tenant=other_tenant)
            self.foreign_class = ClassFactory(tenant=other_tenant)
            self.foreign_section = SectionFactory(
                tenant=other_tenant, campus=self.foreign_campus, school_class=self.foreign_class
            )

    def _foreign_targets(self) -> tuple[dict, ...]:
        return (
            {
                "audience_type": AudienceType.CLASS,
                "audience_filter": {"class_ids": [str(self.foreign_class.pk)]},
            },
            {
                "audience_type": AudienceType.SECTION,
                "audience_filter": {"section_ids": [str(self.foreign_section.pk)]},
            },
            {"audience_type": AudienceType.ALL, "campus_id": str(self.foreign_campus.pk)},
        )

    def test_creating_an_announcement_for_foreign_targets_is_404(self) -> None:
        for target in self._foreign_targets():
            with self.subTest(target=target):
                response = self.client.post(
                    "/api/v1/announcements",
                    {"title": "Sports day", "body": "Friday.", **target},
                    format="json",
                )

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.tenant.id):
            self.assertFalse(Announcement.objects.exists())

    def test_patching_an_announcement_to_foreign_targets_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            announcement = AnnouncementFactory(tenant=self.tenant, created_by=self.user.pk)

        for target in self._foreign_targets():
            with self.subTest(target=target):
                response = self.client.patch(
                    f"/api/v1/announcements/{announcement.pk}", target, format="json"
                )

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.tenant.id):
            announcement.refresh_from_db()
        self.assertEqual(announcement.audience_type, AudienceType.ALL)
        self.assertIsNone(announcement.audience_filter)
        self.assertIsNone(announcement.campus_id)

    def test_mixed_own_and_foreign_class_ids_is_404(self) -> None:
        response = self.client.post(
            "/api/v1/announcements",
            {
                "title": "Sports day",
                "body": "Friday.",
                "audience_type": AudienceType.CLASS,
                "audience_filter": {
                    "class_ids": [str(self.own_class.pk), str(self.foreign_class.pk)]
                },
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.tenant.id):
            self.assertFalse(Announcement.objects.exists())

    def test_an_announcement_for_own_targets_is_stored(self) -> None:
        response = self.client.post(
            "/api/v1/announcements",
            {
                "title": "Sports day",
                "body": "Friday.",
                "audience_type": AudienceType.CLASS,
                "audience_filter": {"class_ids": [str(self.own_class.pk)]},
                "campus_id": str(self.own_campus.pk),
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        with tenant_context(self.tenant.id):
            stored = Announcement.objects.get()
        self.assertEqual(stored.audience_filter, {"class_ids": [str(self.own_class.pk)]})

    def test_creating_a_notice_for_a_foreign_class_is_404(self) -> None:
        response = self.client.post(
            "/api/v1/notices",
            {
                "title": "Exams",
                "body": "Next month.",
                "audience_type": AudienceType.CLASS,
                "audience_filter": {"class_ids": [str(self.foreign_class.pk)]},
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.tenant.id):
            self.assertFalse(Notice.objects.exists())

    def test_patching_a_notice_to_a_foreign_class_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            notice = NoticeFactory(tenant=self.tenant, created_by=self.user.pk)

        response = self.client.patch(
            f"/api/v1/notices/{notice.pk}",
            {
                "audience_type": AudienceType.CLASS,
                "audience_filter": {"class_ids": [str(self.foreign_class.pk)]},
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        with tenant_context(self.tenant.id):
            notice.refresh_from_db()
        self.assertEqual(notice.audience_type, AudienceType.ALL)
        self.assertIsNone(notice.audience_filter)
