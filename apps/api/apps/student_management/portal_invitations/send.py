"""Inviting the guardians somebody reviewed, one transaction each.

The job runs after its request, so everything the approval rested on is read again.
"""

from __future__ import annotations

import logging
import uuid
from collections import Counter
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from types import TracebackType
from typing import Any

from django.db import OperationalError as DatabaseError
from kombu.exceptions import OperationalError as BrokerError
from psycopg.errors import DeadlockDetected
from rest_framework.exceptions import ValidationError

from apps.student_management.models import Guardian
from apps.student_management.portal_accounts.services import (
    PORTAL_FEATURE,
    PortalStatus,
    invite_to_portal,
)
from apps.student_management.portal_invitations.children import (
    GUARDIAN_VIEW_KEY,
    INVITE_KEY,
    reachable_guardians,
)
from apps.student_management.portal_invitations.review import (
    SENDABLE,
    InviteProblem,
    InviteState,
    comparable_address,
    opened_child_ids,
    review_version,
    with_invite_state,
)
from core.api.exceptions import Conflict
from core.audit.services import record_system_audit
from core.jobs.models import BackgroundJob
from core.jobs.services import update_progress_if_due
from core.rbac.invitations.exceptions import PortalDisabled
from core.rbac.models import User
from core.rbac.permissions import effective_permission_keys
from core.tenancy.context import tenant_atomic
from core.tenancy.features import is_feature_enabled

logger = logging.getLogger(__name__)

STUDENTS_FEATURE = "module.students"
BULK_INVITE_JOB = "students.portal_invitations"
#: Thousands of these must not delay a password reset, which shares the usual lane.
EMAIL_QUEUE = "bulk"
MAX_REPORTED_ROWS = 500

CHANGED = "changed"
NOT_FOUND = "not_found"
NOT_DELIVERED = "not_delivered"
FAILED = "failed"
_CODES = {
    InviteState.INVITED: "already_invited",
    InviteState.ACTIVE: "already_active",
    InviteState.INACTIVE: "inactive",
}

SENDER_GONE = "The person who sent these invitations can no longer sign in."
SENDER_NOT_ALLOWED = "The person who sent these invitations may no longer invite guardians."
PORTAL_OFF = "The parent portal is turned off."
STUDENTS_OFF = "The students module is turned off."
QUEUE_DOWN = "Emails could not be sent, so the rest were not invited. Send them again later."


class SendingStopped(Exception):
    """Nobody else can be invited; `message` is shown to whoever follows the job."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


@dataclass
class Tally:
    total: int
    invited: int = 0
    reasons: Counter[str] = field(default_factory=Counter)
    rows: list[dict[str, str]] = field(default_factory=list)

    def add(self, guardian_id: str, code: str | None) -> None:
        if code is None:
            self.invited += 1
            return
        self.reasons[code] += 1
        if len(self.rows) < MAX_REPORTED_ROWS:
            self.rows.append({"guardian_id": guardian_id, "code": code})

    @property
    def done(self) -> int:
        return self.invited + self.reasons.total()

    def report(self) -> dict[str, Any]:
        failed = self.reasons[FAILED] + self.reasons[NOT_DELIVERED]
        return {
            "total": self.total,
            "invited": self.invited,
            "skipped": self.reasons.total() - failed,
            "failed": failed,
            "not_attempted": self.total - self.done,
            "reasons": {code: count for code, count in self.reasons.items() if count},
            "rows": self.rows,
        }


def send_all(job: BackgroundJob, *, actor_id: uuid.UUID, tally: Tally) -> None:
    """Invite each guardian in the payload. `tally` is right even when this raises."""
    written = 0
    operator_id = job.payload["impersonated_by"]
    operator = uuid.UUID(operator_id) if operator_id else None
    for item in job.payload["guardians"]:
        code = send_one(item, tenant_id=job.tenant_id, actor_id=actor_id, operator_id=operator)
        tally.add(item["id"], code)
        if code == NOT_DELIVERED:
            raise SendingStopped(QUEUE_DOWN)
        written = update_progress_if_due(
            job=job, done=tally.done, total=tally.total, last_written=written
        )


def send_one(
    item: Mapping[str, str],
    *,
    tenant_id: uuid.UUID,
    actor_id: uuid.UUID,
    operator_id: uuid.UUID | None = None,
) -> str | None:
    """None when the guardian was invited, else why not. Raises only `SendingStopped`."""

    def attempt() -> str | None:
        # The email is queued as this transaction commits, so a refusal surfaces here too.
        with tenant_atomic(tenant_id):
            return _invite(item, tenant_id=tenant_id, actor_id=actor_id, operator_id=operator_id)

    try:
        return _retry_deadlock(attempt)
    except SendingStopped:
        raise
    except PortalDisabled as refusal:
        raise SendingStopped(PORTAL_OFF) from refusal
    except BrokerError:
        return NOT_DELIVERED
    except Conflict as refusal:
        return refusal.default_code
    except ValidationError:
        return InviteProblem.NO_EMAIL.value
    except Exception as failure:
        logger.exception(
            "portal invitation for guardian %s failed", item["id"], exc_info=without_text(failure)
        )
        return FAILED


def _retry_deadlock(attempt: Callable[[], str | None]) -> str | None:
    """An accept or a withdrawal locks the same rows the other way round; one retry is enough."""
    try:
        return attempt()
    except DatabaseError as failure:
        if not isinstance(failure.__cause__, DeadlockDetected):
            raise
        return attempt()


def _invite(
    item: Mapping[str, str],
    *,
    tenant_id: uuid.UUID,
    actor_id: uuid.UUID,
    operator_id: uuid.UUID | None,
) -> str | None:
    sender = _sender(tenant_id=tenant_id, actor_id=actor_id)
    guardian = (
        reachable_guardians(sender).filter(pk=item["id"]).select_for_update(of=("self",)).first()
    )
    if guardian is None:
        return NOT_FOUND
    row = with_invite_state(
        Guardian.objects.filter(pk=guardian.pk),
        tenant_id=tenant_id,
        address=comparable_address(guardian),
    ).values("invite_state", "invite_problem")[0]
    state = row["invite_state"]
    if state not in SENDABLE:
        code: str = row["invite_problem"] or _CODES[InviteState(state)]
        return code
    opened = opened_child_ids([guardian.pk])
    if review_version(guardian, child_ids=opened.get(guardian.pk, [])) != item["version"]:
        return CHANGED
    invite_to_portal(person=guardian, actor_id=actor_id, queue=EMAIL_QUEUE)
    # As the single invitation records it.
    record_system_audit(
        tenant_id,
        "invite",
        guardian,
        context={"portal_status": PortalStatus.INVITED.value},
        actor_id=actor_id,
        impersonated_by=operator_id,
    )
    return None


def _sender(*, tenant_id: uuid.UUID, actor_id: uuid.UUID) -> User:
    user = User.objects.filter(
        pk=actor_id, tenant_id=tenant_id, is_active=True, deleted_at__isnull=True
    ).first()
    if user is None:
        raise SendingStopped(SENDER_GONE)
    if not is_feature_enabled(PORTAL_FEATURE, tenant_id=tenant_id):
        raise SendingStopped(PORTAL_OFF)
    if not is_feature_enabled(STUDENTS_FEATURE, tenant_id=tenant_id):
        raise SendingStopped(STUDENTS_OFF)
    if not {GUARDIAN_VIEW_KEY, INVITE_KEY} <= set(effective_permission_keys(user)):
        raise SendingStopped(SENDER_NOT_ALLOWED)
    return user


def without_text(
    failure: Exception,
) -> tuple[type[Exception], Exception, TracebackType | None]:
    """Log details with the failure's type and stack. Its text may hold a name or an address."""
    return RuntimeError, RuntimeError(type(failure).__name__), failure.__traceback__
