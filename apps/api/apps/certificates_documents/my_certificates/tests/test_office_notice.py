"""Who in the office hears of a request."""

from __future__ import annotations

from unittest import mock

from apps.certificates_documents.documents.tests.base import (
    GENERATE,
    PREPARER_KEYS,
    VIEW,
)
from apps.certificates_documents.my_certificates.tests.base import PortalAPITestCase
from apps.certificates_documents.notifications import REQUEST_RECEIVED
from apps.certificates_documents.tests.factories import CampusFactory, UserFactory, grant
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class OfficeNoticeTests(PortalAPITestCase):
    def colleague(self, *keys: str, **scope):
        user = UserFactory(tenant=self.tenant)
        grant(user, *keys, **scope)
        return user

    def notices(self) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key=REQUEST_RECEIVED))

    def test_office_notified_only_within_campus(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        here = self.colleague(*PREPARER_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        self.colleague(*PREPARER_KEYS, scope=RecordScope.CAMPUS, scope_ref=elsewhere.pk)

        document_id = self.ask(self.requestable(name="Bonafide")).json()["data"]["id"]

        (notice,) = self.notices()
        self.assertEqual(notice.user_id, here.pk)
        self.assertEqual(notice.body, "Bonafide was requested for Ayesha Khan.")
        self.assertEqual(notice.category, "general")
        self.assertEqual(str(notice.source_id), document_id)

    def test_only_staff_who_can_open_and_prepare_it_are_told(self) -> None:
        self.colleague(VIEW)
        self.colleague(GENERATE)
        self.colleague(*PREPARER_KEYS, is_restricted_principal=True)
        preparer = self.colleague(*PREPARER_KEYS)

        self.ask(self.requestable())

        self.assertEqual([notice.user_id for notice in self.notices()], [preparer.pk])

    def test_a_refused_request_tells_nobody(self) -> None:
        self.colleague(*PREPARER_KEYS)
        template = self.requestable()
        self.ask(template)

        self.assertEqual(self.ask(template).status_code, 422)

        self.assertEqual(len(self.notices()), 1)

    def test_a_failed_notice_keeps_the_request(self) -> None:
        self.colleague(*PREPARER_KEYS)

        with (
            mock.patch(
                "apps.certificates_documents.notifications.notify", side_effect=RuntimeError
            ),
            self.assertLogs("apps.certificates_documents.my_certificates.services", "ERROR"),
        ):
            response = self.ask(self.requestable())

        self.assertEqual(response.status_code, 201, response.json())
        self.assertEqual(self.document_count(), 1)

    def test_a_request_nobody_can_be_told_of_is_logged(self) -> None:
        with self.assertLogs("apps.certificates_documents.notifications", "WARNING"):
            response = self.ask(self.requestable())

        self.assertEqual(response.status_code, 201, response.json())
