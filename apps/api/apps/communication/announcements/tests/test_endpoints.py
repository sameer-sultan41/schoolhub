"""Announcements — HTTP endpoint round trips."""

from __future__ import annotations

from rest_framework import status

from apps.communication.models import AnnouncementStatus, AudienceType
from apps.communication.tests.base import CommunicationAPITestCase
from apps.communication.tests.factories import AnnouncementFactory, UserFactory
from core.tenancy.context import tenant_context


class AnnouncementEndpointTests(CommunicationAPITestCase):
    def test_create_and_publish_round_trip(self) -> None:
        with tenant_context(self.tenant.id):
            recipient = UserFactory(tenant=self.tenant)

        response = self.client.post(
            "/api/v1/announcements",
            {
                "title": "Sports day",
                "body": "Sports day is next Friday.",
                "audience_type": AudienceType.CUSTOM,
                "audience_filter": {"user_ids": [str(recipient.pk)]},
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        announcement_id = response.data["id"]

        response = self.client.post(f"/api/v1/announcements/{announcement_id}:publish")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual(response.data["data"]["status"], AnnouncementStatus.PUBLISHED)

    def test_publishing_with_zero_recipients_is_refused_with_a_422(self) -> None:
        with tenant_context(self.tenant.id):
            announcement = AnnouncementFactory(
                tenant=self.tenant,
                audience_type=AudienceType.CUSTOM,
                audience_filter={"user_ids": []},
            )

        response = self.client.post(f"/api/v1/announcements/{announcement.pk}:publish")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)


class AnnouncementEditRuleTests(CommunicationAPITestCase):
    """Only a draft or scheduled announcement is edited, and only a draft deleted."""

    def _announcement(self, status_value: str):
        with tenant_context(self.tenant.id):
            return AnnouncementFactory(
                tenant=self.tenant, created_by=self.user.pk, status=status_value, title="Before"
            )

    def test_patch_published_announcement_is_422(self) -> None:
        announcement = self._announcement(AnnouncementStatus.PUBLISHED)

        response = self.client.patch(
            f"/api/v1/announcements/{announcement.pk}", {"title": "After"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        with tenant_context(self.tenant.id):
            announcement.refresh_from_db()
        self.assertEqual(announcement.title, "Before")

    def test_patch_archived_announcement_is_422(self) -> None:
        announcement = self._announcement(AnnouncementStatus.ARCHIVED)

        response = self.client.patch(
            f"/api/v1/announcements/{announcement.pk}", {"title": "After"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_patch_draft_announcement_succeeds(self) -> None:
        announcement = self._announcement(AnnouncementStatus.DRAFT)

        response = self.client.patch(
            f"/api/v1/announcements/{announcement.pk}", {"title": "After"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        with tenant_context(self.tenant.id):
            announcement.refresh_from_db()
        self.assertEqual(announcement.title, "After")

    def test_delete_published_announcement_is_422(self) -> None:
        announcement = self._announcement(AnnouncementStatus.PUBLISHED)

        response = self.client.delete(f"/api/v1/announcements/{announcement.pk}")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        with tenant_context(self.tenant.id):
            announcement.refresh_from_db()
        self.assertIsNone(announcement.deleted_at)

    def test_delete_draft_announcement_soft_deletes(self) -> None:
        announcement = self._announcement(AnnouncementStatus.DRAFT)

        response = self.client.delete(f"/api/v1/announcements/{announcement.pk}")

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        with tenant_context(self.tenant.id):
            announcement.refresh_from_db()
        self.assertIsNotNone(announcement.deleted_at)
