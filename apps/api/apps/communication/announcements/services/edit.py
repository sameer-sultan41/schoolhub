"""Which announcements may still be edited or deleted, read under the row lock `:publish` takes."""

from __future__ import annotations

from apps.communication.models import Announcement, AnnouncementStatus
from core.api.exceptions import DomainRuleViolation

# A published or archived announcement has reached its audience; its text is the record.
EDITABLE_STATUSES = (AnnouncementStatus.DRAFT, AnnouncementStatus.SCHEDULED)


def lock_for_edit(announcement: Announcement) -> Announcement:
    """The row locked, if it is still a draft or scheduled; else 422.

    Locked so a concurrent `:publish` (which locks too) cannot land between the
    check and the write.
    """
    locked = Announcement.objects.select_for_update().get(pk=announcement.pk)
    if locked.status not in EDITABLE_STATUSES:
        raise DomainRuleViolation(
            {"status": "Only a draft or scheduled announcement can be edited."}
        )
    return locked


def lock_for_delete(announcement: Announcement) -> Announcement:
    """The row locked, if it is still a draft; else 422."""
    locked = Announcement.objects.select_for_update().get(pk=announcement.pk)
    if locked.status != AnnouncementStatus.DRAFT:
        raise DomainRuleViolation({"status": "Only a draft announcement can be deleted."})
    return locked
