"""`services/edit.py`: the draft-only rules read the locked row, not the caller's copy (L30)."""

from __future__ import annotations

from apps.communication.announcements.services.edit import lock_for_delete, lock_for_edit
from apps.communication.models import Announcement, AnnouncementStatus
from apps.communication.tests.base import CommunicationAPITestCase
from apps.communication.tests.factories import AnnouncementFactory
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_context


class AnnouncementEditLockTests(CommunicationAPITestCase):
    def stale_draft_published_meanwhile(self) -> Announcement:
        """A draft as the request loaded it, published by a concurrent `:publish` since."""
        with tenant_context(self.tenant.id):
            stale = AnnouncementFactory(tenant=self.tenant, status=AnnouncementStatus.DRAFT)
            Announcement.objects.filter(pk=stale.pk).update(status=AnnouncementStatus.PUBLISHED)
        return stale

    def test_edit_is_refused_when_the_row_was_published_after_it_was_loaded(self) -> None:
        stale = self.stale_draft_published_meanwhile()

        with tenant_context(self.tenant.id), self.assertRaises(DomainRuleViolation):
            lock_for_edit(stale)

    def test_delete_is_refused_when_the_row_was_published_after_it_was_loaded(self) -> None:
        stale = self.stale_draft_published_meanwhile()

        with tenant_context(self.tenant.id), self.assertRaises(DomainRuleViolation):
            lock_for_delete(stale)

    def test_a_scheduled_announcement_is_editable_but_not_deletable(self) -> None:
        with tenant_context(self.tenant.id):
            scheduled = AnnouncementFactory(tenant=self.tenant, status=AnnouncementStatus.SCHEDULED)

            self.assertEqual(lock_for_edit(scheduled).pk, scheduled.pk)
            with self.assertRaises(DomainRuleViolation):
                lock_for_delete(scheduled)
