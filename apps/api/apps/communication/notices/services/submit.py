"""draft -> pending_approval."""

from __future__ import annotations

import uuid

from apps.communication.models import Notice, NoticeStatus
from apps.communication.notices.services.locking import locked_notice
from core.api.exceptions import DomainRuleViolation


def submit_notice(notice: Notice, *, actor_id: uuid.UUID) -> Notice:
    locked = locked_notice(notice)
    if locked.status != NoticeStatus.DRAFT:
        raise DomainRuleViolation(
            {"status": f"Only a draft notice can be submitted (this one is {locked.status})."}
        )
    locked.status = NoticeStatus.PENDING_APPROVAL
    # Every submit re-stamps it: the approval gate reads the latest submitter (L57).
    locked.submitted_by = actor_id
    locked.updated_by = actor_id
    locked.save(update_fields=["status", "submitted_by", "updated_by", "updated_at"])
    return locked
