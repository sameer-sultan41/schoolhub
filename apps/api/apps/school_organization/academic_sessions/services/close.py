"""`close_session` — active → closed (module doc §7.2).

Takes a row lock and runs inside an explicit transaction for the same reason
`activate_session` does: "exactly one current session per tenant" is a
partial unique index, and without the lock two simultaneous transitions
would race to an IntegrityError instead of an orderly 409.
"""

from __future__ import annotations

import uuid

from django.db import transaction

from apps.school_organization.academic_sessions.services.locking import locked_session
from apps.school_organization.models import AcademicSession, SessionStatus
from apps.school_organization.session_readiness import (
    UnfinishedWork,
    assert_acknowledged,
    unfinished_before_close,
)
from core.api.exceptions import Conflict


@transaction.atomic
def close_session(
    session: AcademicSession, *, actor_id: uuid.UUID, acknowledge_unfinished: bool = False
) -> tuple[AcademicSession, list[UnfinishedWork]]:
    """Close an active session, locking it against further transactional writes (§7.2).

    Unfinished work refuses the close until it is acknowledged; it is returned for the audit.
    """
    session = locked_session(session)

    if session.status != SessionStatus.ACTIVE:
        raise Conflict(f"Only an active session can be closed; this one is {session.status}.")

    unfinished = unfinished_before_close(session)
    assert_acknowledged(unfinished, acknowledged=acknowledge_unfinished)

    session.status = SessionStatus.CLOSED
    session.is_current = False
    session.updated_by = actor_id
    session.save(update_fields=["status", "is_current", "updated_by", "updated_at"])
    return session, unfinished
