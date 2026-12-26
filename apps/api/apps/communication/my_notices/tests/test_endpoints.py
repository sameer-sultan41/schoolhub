"""`/my-notices` and `:acknowledge`: every role reads and confirms what it was sent, only that.

URLs are literal strings: the URL is the contract.
"""

from __future__ import annotations

from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework import status

from apps.communication.models import AudienceType, Notice, NoticeStatus
from apps.communication.notices.services.publish import publish_notice
from apps.communication.tests.base import CommunicationAPITestCase
from apps.communication.tests.factories import (
    NoticeFactory,
    TenantFactory,
    UserFactory,
    authenticate,
)
from apps.school_organization.tests.factories import grant_default_role
from core.notifications.models import Notification
from core.rbac.cache import evict_rbac_caches
from core.rbac.models import RecordScope, User
from core.rbac.roles import ALL_TENANT_ROLES, PORTAL_ROLES
from core.tenancy.context import tenant_context

URL = "/api/v1/my-notices"
PORTAL_FIELDS = {
    "id",
    "notice_no",
    "title",
    "body",
    "notice_type",
    "published_at",
    "requires_acknowledgment",
    "acknowledged_at",
}


class MyNoticesTestCase(CommunicationAPITestCase):
    def member(self, role: str, *, scope: str = RecordScope.ALL) -> User:
        with tenant_context(self.tenant.id):
            user = UserFactory(tenant=self.tenant)
            granted = grant_default_role(user, role, scope=scope)
            if role in PORTAL_ROLES:
                # As a real school's role: without it a staff-only gate would let a guardian in.
                granted.is_restricted_principal = True
                granted.save(update_fields=["is_restricted_principal"])
                evict_rbac_caches([user.pk])
        return user

    def publish_to(self, *recipients: User) -> Notice:
        """A notice asking for acknowledgement, sent to exactly `recipients`."""
        with tenant_context(self.tenant.id), self.captureOnCommitCallbacks(execute=True):
            notice = NoticeFactory(
                tenant=self.tenant,
                created_by=self.user.pk,
                status=NoticeStatus.PENDING_APPROVAL,
                audience_type=AudienceType.CUSTOM,
                audience_filter={"user_ids": [str(user.pk) for user in recipients]},
                requires_acknowledgment=True,
            )
            return publish_notice(notice, actor_id=UserFactory(tenant=self.tenant).pk)

    def plant_delivery(self, notice: Notice, user: User) -> None:
        """A stray delivery row, so only the notice's own state or tenant can hide it."""
        with tenant_context(self.tenant.id):
            Notification.objects.create(
                tenant_id=self.tenant.pk,
                user_id=user.pk,
                event_key="communication.notice-published",
                title="Notice",
                body="Notice",
                source_type="notice",
                source_id=notice.pk,
            )

    def listed_ids(self) -> list[str]:
        response = self.client.get(URL)
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        return [row["id"] for row in response.data["data"]]

    def acknowledge(self, notice: Notice):
        return self.client.post(f"/api/v1/notices/{notice.pk}:acknowledge")

    def acknowledged_at(self, notice: Notice, user: User):
        with tenant_context(self.tenant.id):
            return Notification.objects.get(source_id=notice.pk, user_id=user.pk).acknowledged_at


class ReceivedNoticeTests(MyNoticesTestCase):
    def assert_reads_and_acknowledges(self, user: User) -> None:
        notice = self.publish_to(user)
        authenticate(self.client, user)

        self.assertEqual(self.listed_ids(), [str(notice.pk)])
        self.assertEqual(self.acknowledge(notice).status_code, status.HTTP_200_OK)
        detail = self.client.get(f"{URL}/{notice.pk}")
        self.assertEqual(detail.status_code, status.HTTP_200_OK, detail.data)
        self.assertIsNotNone(detail.data["acknowledged_at"])

    def test_every_role_reads_and_acknowledges_what_it_was_sent(self) -> None:
        for role in ALL_TENANT_ROLES:
            with self.subTest(role=role):
                scope = RecordScope.OWN if role in PORTAL_ROLES else RecordScope.ALL
                self.assert_reads_and_acknowledges(self.member(role, scope=scope))

    def test_a_narrower_role_scope_does_not_hide_a_received_notice(self) -> None:
        for role, scope in (
            ("teacher", RecordScope.ASSIGNED),
            ("class_teacher", RecordScope.ASSIGNED),
            ("accountant", RecordScope.CAMPUS),
        ):
            with self.subTest(role=role, scope=scope):
                self.assert_reads_and_acknowledges(self.member(role, scope=scope))

    def test_a_notice_author_still_gets_only_their_own_in_the_recipient_shape(self) -> None:
        admin = self.member("school_admin")
        self.publish_to(self.member("teacher"))
        received = self.publish_to(admin)
        authenticate(self.client, admin)

        rows = self.client.get(URL).data["data"]

        self.assertEqual([row["id"] for row in rows], [str(received.pk)])
        self.assertEqual(set(rows[0]), PORTAL_FIELDS)

    def test_an_unpublished_notice_is_404_even_with_a_delivery_row(self) -> None:
        teacher = self.member("teacher")
        authenticate(self.client, teacher)
        for state in (NoticeStatus.DRAFT, NoticeStatus.PENDING_APPROVAL):
            with self.subTest(state=state):
                with tenant_context(self.tenant.id):
                    notice = NoticeFactory(
                        tenant=self.tenant, status=state, requires_acknowledgment=True
                    )
                self.plant_delivery(notice, teacher)

                self.assertEqual(self.listed_ids(), [])
                detail = self.client.get(f"{URL}/{notice.pk}")
                self.assertEqual(detail.status_code, status.HTTP_404_NOT_FOUND)
                self.assertEqual(self.acknowledge(notice).status_code, status.HTTP_404_NOT_FOUND)

    def test_another_tenants_published_notice_is_404(self) -> None:
        teacher = self.member("teacher")
        other_tenant = TenantFactory()
        with tenant_context(other_tenant.id):
            foreign = NoticeFactory(
                tenant=other_tenant,
                status=NoticeStatus.PUBLISHED,
                requires_acknowledgment=True,
            )
        self.plant_delivery(foreign, teacher)
        authenticate(self.client, teacher)

        self.assertEqual(self.listed_ids(), [])
        detail = self.client.get(f"{URL}/{foreign.pk}")
        self.assertEqual(detail.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.acknowledge(foreign).status_code, status.HTTP_404_NOT_FOUND)

    def test_a_non_recipient_cannot_acknowledge(self) -> None:
        recipient = self.member("teacher")
        notice = self.publish_to(recipient)
        # Reads every notice under `notice.view`, and was not sent this one.
        authenticate(self.client, self.member("school_admin"))

        self.assertEqual(self.acknowledge(notice).status_code, status.HTTP_404_NOT_FOUND)
        self.assertIsNone(self.acknowledged_at(notice, recipient))

    def test_a_second_acknowledgement_keeps_the_first_time(self) -> None:
        teacher = self.member("teacher")
        notice = self.publish_to(teacher)
        authenticate(self.client, teacher)
        self.acknowledge(notice)
        first = self.acknowledged_at(notice, teacher)

        self.assertEqual(self.acknowledge(notice).status_code, status.HTTP_200_OK)
        self.assertEqual(self.acknowledged_at(notice, teacher), first)

    def test_reading_needs_the_received_notice_key(self) -> None:
        with tenant_context(self.tenant.id):
            keyless = UserFactory(tenant=self.tenant)
        authenticate(self.client, keyless)

        self.assertEqual(self.client.get(URL).status_code, status.HTTP_403_FORBIDDEN)

    def test_the_list_query_count_does_not_grow_with_rows(self) -> None:
        teacher = self.member("teacher")
        authenticate(self.client, teacher)
        self.publish_to(teacher)
        self.listed_ids()
        with CaptureQueriesContext(connection) as one:
            self.listed_ids()
        self.publish_to(teacher)
        self.publish_to(teacher)
        self.listed_ids()
        with CaptureQueriesContext(connection) as three:
            self.assertEqual(len(self.listed_ids()), 3)

        self.assertEqual(len(three), len(one))
