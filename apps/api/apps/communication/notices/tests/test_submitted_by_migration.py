"""`0008_notice_submitted_by`'s data step and its reverse guard.

Called directly with the current app registry and no schema editor, as
`examinations/tests/test_results_processed_by.py` does for its 0012.
"""

from __future__ import annotations

import importlib

from django.apps import apps as django_apps

from apps.communication.models import NoticeStatus
from apps.communication.tests.base import CommunicationAPITestCase
from apps.communication.tests.factories import NoticeFactory, UserFactory
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context


class SubmittedByMigrationTests(CommunicationAPITestCase):
    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        cls.migration = importlib.import_module(
            "apps.communication.migrations.0008_notice_submitted_by"
        )

    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.drafter = UserFactory(tenant=self.tenant)
            self.resubmitter = UserFactory(tenant=self.tenant)
            self.approver = UserFactory(tenant=self.tenant)

    def notice(self, status: str, **kwargs):
        with tenant_context(self.tenant.id):
            return NoticeFactory(
                tenant=self.tenant, created_by=self.drafter.pk, status=status, **kwargs
            )

    def submitted_by_audit(self, notice, actor) -> None:
        AuditLog.objects.create(
            tenant=self.tenant,
            actor=actor,
            action="submit",
            resource_type="communication.notice",
            resource_id=notice.pk,
        )

    def stamp_of(self, notice):
        with tenant_context(self.tenant.id):
            notice.refresh_from_db()
        return notice.submitted_by

    def test_a_resubmitted_pending_notice_names_its_latest_submitter(self) -> None:
        notice = self.notice(NoticeStatus.PENDING_APPROVAL)
        self.submitted_by_audit(notice, self.drafter)
        self.submitted_by_audit(notice, self.resubmitter)

        self.migration.backfill_submitted_by(django_apps, None)

        self.assertEqual(self.stamp_of(notice), self.resubmitter.pk)

    def test_a_pending_notice_with_no_submit_audit_falls_back_to_its_drafter(self) -> None:
        notice = self.notice(NoticeStatus.PENDING_APPROVAL)

        self.migration.backfill_submitted_by(django_apps, None)

        self.assertEqual(self.stamp_of(notice), self.drafter.pk)

    def test_a_published_notice_is_filled_from_its_drafter_and_a_draft_is_left_null(self) -> None:
        published = self.notice(NoticeStatus.PUBLISHED, approved_by=self.approver.pk)
        self.submitted_by_audit(published, self.approver)
        draft = self.notice(NoticeStatus.DRAFT)

        self.migration.backfill_submitted_by(django_apps, None)

        self.assertEqual(self.stamp_of(published), self.drafter.pk)
        self.assertIsNone(self.stamp_of(draft))

    def test_reverse_refuses_while_a_drafter_approved_their_own_notice(self) -> None:
        self.notice(
            NoticeStatus.PUBLISHED,
            submitted_by=self.resubmitter.pk,
            approved_by=self.drafter.pk,
        )

        with self.assertRaisesMessage(RuntimeError, "1 notice(s)"):
            self.migration.refuse_reverse_if_drafter_approved(django_apps, None)

    def test_reverse_passes_when_no_drafter_approved(self) -> None:
        self.notice(NoticeStatus.PUBLISHED, approved_by=self.approver.pk)

        self.migration.refuse_reverse_if_drafter_approved(django_apps, None)
