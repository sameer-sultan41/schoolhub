"""`/delivery-logs` — HTTP endpoint round trips."""

from __future__ import annotations

import uuid

from rest_framework import status

from apps.communication.tests.base import CommunicationAPITestCase, PlatformTemplateFixtureMixin
from core.notifications.catalog import registry as catalog
from core.notifications.models import (
    DeliveryLog,
    DeliveryStatus,
    Notification,
    NotificationCategory,
    NotificationChannel,
)
from core.notifications.services import mask_address
from core.notifications.templates import registry as platform_templates
from core.tenancy.context import tenant_context

CODE = "communication-api-test.event"


class DeliveryLogEndpointTests(CommunicationAPITestCase):
    def test_post_patch_and_delete_are_not_allowed(self) -> None:
        for method in ("post", "patch", "delete"):
            with self.subTest(method=method):
                response = getattr(self.client, method)("/api/v1/delivery-logs")
                self.assertEqual(response.status_code, status.HTTP_405_METHOD_NOT_ALLOWED)


class DeliveryLogListAndRetrieveTests(CommunicationAPITestCase):
    def _log(self, *, template_code: str, address: str = "parent@example.test") -> DeliveryLog:
        with tenant_context(self.tenant.id):
            notification = Notification.objects.create(
                tenant_id=self.tenant.pk,
                user_id=uuid.uuid4(),
                event_key="test.event",
                title="Hi",
                body="Body",
            )
            return DeliveryLog.objects.create(
                tenant_id=self.tenant.pk,
                notification=notification,
                channel=NotificationChannel.EMAIL,
                template_code=template_code,
                subject="Ayesha was absent",
                body="Ayesha was absent today.",
                recipient_address=mask_address(address),
                status=DeliveryStatus.FAILED,
                error_message="Mailbox full.",
            )

    def test_filter_by_template_code(self) -> None:
        wanted = self._log(template_code="attendance.absence-alert")
        self._log(template_code="fees.invoice-issued")

        response = self.client.get("/api/v1/delivery-logs?template_code=attendance.absence-alert")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual([row["id"] for row in response.json()["data"]], [str(wanted.pk)])

    def test_list_omits_subject_and_body(self) -> None:
        self._log(template_code="attendance.absence-alert")

        response = self.client.get("/api/v1/delivery-logs")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        [row] = response.json()["data"]
        self.assertNotIn("body", row)
        self.assertNotIn("subject", row)
        # Stored masked by `notify()`; the list returns it as stored.
        self.assertEqual(row["recipient_address"], "pa****@example.test")

    def test_retrieve_returns_subject_and_body(self) -> None:
        log = self._log(template_code="attendance.absence-alert")

        response = self.client.get(f"/api/v1/delivery-logs/{log.pk}")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        row = response.json()["data"]
        self.assertEqual(row["subject"], "Ayesha was absent")
        self.assertEqual(row["body"], "Ayesha was absent today.")
        self.assertEqual(row["error_message"], "Mailbox full.")


class DeliverySummaryEndpointTests(PlatformTemplateFixtureMixin, CommunicationAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self._saved_catalog = catalog._triggers.copy()
        catalog.register(
            CODE,
            template_code=CODE,
            category=NotificationCategory.GENERAL,
            channels={NotificationChannel.IN_APP},
            variables={"name"},
        )
        platform_templates.register(
            CODE,
            channel=NotificationChannel.IN_APP,
            subject="Hi {{ name }}",
            body="Body for {{ name }}",
            variables={"name"},
        )

    def tearDown(self) -> None:
        catalog._triggers = self._saved_catalog
        super().tearDown()

    def test_summary_groups_by_channel_by_default(self) -> None:
        from core.notifications.services import Recipient, notify

        with self.captureOnCommitCallbacks(execute=False), tenant_context(self.tenant.id):
            notify(
                CODE,
                tenant_id=self.tenant.pk,
                recipients=[Recipient(user_id=self.user.pk)],
                context={"name": "Ayesha"},
            )

        response = self.client.get("/api/v1/delivery-logs:summary")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual(response.data["data"], [{"group": NotificationChannel.IN_APP, "count": 1}])

    def test_summary_rejects_an_unknown_group_by(self) -> None:
        response = self.client.get("/api/v1/delivery-logs:summary?group_by=nonsense")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
