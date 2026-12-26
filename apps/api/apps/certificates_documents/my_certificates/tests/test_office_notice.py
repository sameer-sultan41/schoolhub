"""Who in the office hears of a request, and when."""

from __future__ import annotations

from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.certificates_documents.documents.tests.base import (
    GENERATE,
    PREPARER_KEYS,
    VIEW,
)
from apps.certificates_documents.models import DocumentStatus
from apps.certificates_documents.my_certificates.tests.base import PortalAPITestCase
from apps.certificates_documents.notifications import REQUEST_RECEIVED
from apps.certificates_documents.tasks import notify_certificate_requested
from apps.certificates_documents.tests.factories import CampusFactory, UserFactory, grant
from core.jobs.tests.base import run_on_commit
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class OfficeNoticeTestCase(PortalAPITestCase):
    def colleague(self, *keys: str, **scope):
        user = UserFactory(tenant=self.tenant)
        grant(user, *keys, **scope)
        return user

    def notices(self) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key=REQUEST_RECEIVED))

    def ask_and_commit(self, template) -> str:
        """The new document's id, once the task its request queued has run."""
        response = run_on_commit(self, lambda: self.ask(template))
        self.assertEqual(response.status_code, 201, response.json())
        return response.json()["data"]["id"]


class RecipientTests(OfficeNoticeTestCase):
    def test_office_notified_only_within_campus(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        here = self.colleague(*PREPARER_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        self.colleague(*PREPARER_KEYS, scope=RecordScope.CAMPUS, scope_ref=elsewhere.pk)

        document_id = self.ask_and_commit(self.requestable(name="Bonafide"))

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

        self.ask_and_commit(self.requestable())

        self.assertEqual([notice.user_id for notice in self.notices()], [preparer.pk])

    def test_a_preparer_whose_view_key_is_for_another_campus_is_not_told(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        split = self.colleague(GENERATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        grant(split, VIEW, scope=RecordScope.CAMPUS, scope_ref=elsewhere.pk)
        preparer = self.colleague(*PREPARER_KEYS)

        self.ask_and_commit(self.requestable())

        self.assertEqual([notice.user_id for notice in self.notices()], [preparer.pk])

    def test_a_request_nobody_can_be_told_of_is_logged(self) -> None:
        with self.assertLogs("apps.certificates_documents.notifications", "WARNING"):
            self.ask_and_commit(self.requestable())

        self.assertEqual(self.notices(), [])


class QueueTests(OfficeNoticeTestCase):
    def test_the_notice_is_queued_only_once_the_request_commits(self) -> None:
        with mock.patch.object(notify_certificate_requested, "delay") as delay:
            with self.captureOnCommitCallbacks() as callbacks:
                response = self.ask(self.requestable())
            self.assertEqual(response.status_code, 201, response.json())
            delay.assert_not_called()

            for callback in callbacks:
                callback()

        delay.assert_called_once_with(
            tenant_id=str(self.tenant.id), document_id=response.json()["data"]["id"]
        )

    def test_a_refused_request_queues_nothing(self) -> None:
        template = self.requestable()
        self.assertEqual(self.ask(template).status_code, 201)

        with mock.patch.object(notify_certificate_requested, "delay") as delay:
            response = run_on_commit(self, lambda: self.ask(template))

        self.assertEqual(response.status_code, 422)
        delay.assert_not_called()

    def test_a_queue_that_is_down_keeps_the_request(self) -> None:
        with (
            mock.patch.object(notify_certificate_requested, "delay", side_effect=ConnectionError),
            self.assertLogs("django.test", "ERROR"),
        ):
            self.ask_and_commit(self.requestable())

        self.assertEqual(self.document_count(), 1)

    def test_a_second_delivery_tells_nobody_again(self) -> None:
        self.colleague(*PREPARER_KEYS)
        document_id = self.ask_and_commit(self.requestable())
        self.assertEqual(len(self.notices()), 1)

        notify_certificate_requested.delay(tenant_id=str(self.tenant.id), document_id=document_id)

        self.assertEqual(len(self.notices()), 1)

    def test_a_document_that_is_no_longer_a_draft_is_not_announced(self) -> None:
        self.colleague(*PREPARER_KEYS)
        template = self.requestable()
        for state in set(DocumentStatus.values) - {DocumentStatus.DRAFT}:
            with self.subTest(status=state):
                document = self.document(template, status=state)

                notify_certificate_requested.delay(
                    tenant_id=str(self.tenant.id), document_id=str(document.pk)
                )

                self.assertEqual(self.notices(), [])

    def test_a_request_costs_the_same_however_many_staff_could_be_told(self) -> None:
        self.colleague(*PREPARER_KEYS)
        one = self.queries_of_a_request()
        for _ in range(3):
            self.colleague(*PREPARER_KEYS)

        self.assertEqual(self.queries_of_a_request(), one)

    def queries_of_a_request(self) -> int:
        self.ask(self.requestable())  # fills the permission and feature caches
        template = self.requestable()
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(self.ask(template).status_code, 201)
        return len(queries)
