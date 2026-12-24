"""Drafting an admission decision (module doc §7.1, §11; D7, D8).

A draft needs a complete application (§11) under review or on the waitlist, and moves
it to `decision_pending`. A waitlisted applicant's approved waitlist row stays while the
new draft waits (D7's two partial uniques). The drafter is `created_by`, so the CHECK
and `approve_decision` can keep them from approving it. Waitlist places are given on
approval, under the campaign's seat lock, never here.
"""

from __future__ import annotations

import datetime
import uuid

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ErrorDetail, ValidationError

from apps.admissions.admission_decisions.services.common import (
    announce_pending,
    locked_application,
    move,
)
from apps.admissions.applications.services import is_complete
from apps.admissions.applications.state import assert_transition
from apps.admissions.models import (
    AdmissionDecision,
    Application,
    ApplicationStatus,
    DecisionOutcome,
    DecisionStatus,
)

#: Outcomes the applicant must be given a reason for (also a CHECK on the table).
REASON_REQUIRED = (DecisionOutcome.REJECTED, DecisionOutcome.WAITLISTED)


def _assert_fields(
    *, decision: str, reason: str, offer_expires_at: datetime.datetime | None
) -> None:
    errors: dict[str, str] = {}
    if decision in REASON_REQUIRED and not reason:
        errors["reason"] = f"Say why the application is {decision}."
    if decision == DecisionOutcome.ACCEPTED:
        if offer_expires_at is None:
            errors["offer_expires_at"] = "An offer needs an expiry time."
        elif offer_expires_at <= timezone.now():
            errors["offer_expires_at"] = "Choose a time in the future."
    elif offer_expires_at is not None:
        errors["offer_expires_at"] = "Only an accept carries an offer expiry."
    if errors:
        raise ValidationError(errors)


@transaction.atomic
def draft_decision(
    *,
    application: Application,
    decision: str,
    reason: str,
    offer_expires_at: datetime.datetime | None,
    actor_id: uuid.UUID,
) -> AdmissionDecision:
    """A `pending_approval` decision; the application moves to `decision_pending`.

    400 on the field for a missing reason or expiry, and 400 naming every missing
    requirement when the application is incomplete. 409 `invalid_transition` unless the
    application is `under_review` or `waitlisted` (D8), which also refuses a second draft.
    Approvers other than the drafter are told after commit.
    """
    reason = (reason or "").strip()
    _assert_fields(decision=decision, reason=reason, offer_expires_at=offer_expires_at)
    application = locked_application(application.pk)
    assert_transition(application, ApplicationStatus.DECISION_PENDING)
    complete, missing = is_complete(application)
    if not complete:
        raise ValidationError(
            {
                name: ErrorDetail("Required before a decision is drafted.", code="incomplete")
                for name in missing
            }
        )
    row = AdmissionDecision.objects.create(
        tenant_id=application.tenant_id,
        application=application,
        decision=decision,
        status=DecisionStatus.PENDING_APPROVAL,
        reason=reason,
        offer_expires_at=offer_expires_at,
        created_by=actor_id,
        updated_by=actor_id,
    )
    move(application, ApplicationStatus.DECISION_PENDING, actor_id)
    announce_pending(row)
    return row
