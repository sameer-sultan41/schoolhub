"""Approving or returning a drafted decision (module doc §7.1, §11; D7, D8, D9).

Approval takes the campaign's seat lock (`campaigns.services.lock_campaign_seats`)
before it locks the application and the decision, so the seat count and the waitlist
places it reads cannot change until it commits: two approvers cannot both take the last
seat, or both get waitlist place 7. Enrolling (C4) takes the same lock.

The approved decision replaces the application's earlier approved one (a waitlist row),
which becomes `superseded` in the same transaction (D7). A return restores the status
the application had before the draft: `waitlisted` while an approved waitlist row
stands, otherwise `under_review`, so nobody loses a waitlist place by accident.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass

from django.db import transaction
from django.db.models import Max
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import ValidationError

from apps.admissions.admission_decisions.services.common import (
    announce_outcome,
    assert_pending,
    locked_application,
    locked_decision,
    move,
)
from apps.admissions.applications.state import assert_transition
from apps.admissions.campaigns.services import lock_campaign_seats, seats_filled
from apps.admissions.models import (
    AdmissionCampaign,
    AdmissionDecision,
    Application,
    ApplicationStatus,
    DecisionOutcome,
    DecisionStatus,
)
from core.api.exceptions import CodedAPIException, Conflict

#: The application status each approved outcome moves to (D8).
OUTCOME_STATUS: dict[str, str] = {
    DecisionOutcome.ACCEPTED: ApplicationStatus.ACCEPTED,
    DecisionOutcome.REJECTED: ApplicationStatus.REJECTED,
    DecisionOutcome.WAITLISTED: ApplicationStatus.WAITLISTED,
}


@dataclass(frozen=True)
class Approved:
    decision: AdmissionDecision
    #: The approved decision this one replaced (D7), now `superseded`; None when none stood.
    superseded: AdmissionDecision | None


class DrafterCannotApprove(Conflict):
    default_detail = "The person who drafted a decision cannot approve it."


class SeatTargetExceeded(CodedAPIException):
    """An accept past the campaign's `seats_target` without a `seat_override_reason`.

    `meta` is `{seats_target, seats_filled}`, read under the campaign's seat lock.
    """

    status_code = status.HTTP_400_BAD_REQUEST
    default_detail = (
        "Every seat in this campaign is filled. Give a seat_override_reason to accept anyway."
    )
    default_code = "seat_target_exceeded"


def _seat_override_reason(campaign: AdmissionCampaign, given: str | None) -> str:
    """Empty while a seat is free; past the target, the reason given (400 without one)."""
    if campaign.seats_target is None:
        return ""
    filled = seats_filled(campaign.pk)
    if filled < campaign.seats_target:
        return ""
    reason = (given or "").strip()
    if not reason:
        raise SeatTargetExceeded(
            meta={"seats_target": campaign.seats_target, "seats_filled": filled}
        )
    return reason


def _next_waitlist_place(application: Application) -> int:
    """One past the last approved waitlist place in the application's (campaign, class)."""
    last = (
        AdmissionDecision.objects.alive()
        .filter(
            status=DecisionStatus.APPROVED,
            decision=DecisionOutcome.WAITLISTED,
            application__admission_campaign_id=application.admission_campaign_id,
            application__school_class_id=application.school_class_id,
            application__deleted_at__isnull=True,
        )
        .aggregate(last=Max("waitlist_position"))["last"]
    )
    return (last or 0) + 1


def _standing_decision(application: Application) -> AdmissionDecision | None:
    """The application's approved decision, locked; D7 allows one."""
    return (
        AdmissionDecision.objects.alive()
        .select_for_update(of=("self",))
        .filter(application=application, status=DecisionStatus.APPROVED)
        .first()
    )


@transaction.atomic
def approve_decision(
    *, decision: AdmissionDecision, actor_id: uuid.UUID, seat_override_reason: str | None
) -> Approved:
    """Approve a pending decision and move the application to its outcome.

    409 when the decision is no longer pending (a second approver lost the race), when
    the actor drafted it, or when the application has moved on (withdrawn). An accept
    needs a future `offer_expires_at` (400) and, past `seats_target`, a
    `seat_override_reason` (400 `seat_target_exceeded`). A waitlisted outcome keeps the
    place of the waitlist row it replaces, or takes the next one in its class. The
    applicant is told after commit.
    """
    campaign_id = (
        Application.objects.filter(pk=decision.application_id)
        .values_list("admission_campaign_id", flat=True)
        .get()
    )
    lock_campaign_seats(campaign_id)
    application = locked_application(decision.application_id)
    decision = locked_decision(decision.pk)
    assert_pending(decision)
    # A decision with no recorded drafter fails closed: the CHECK cannot compare a NULL.
    if decision.created_by is None or decision.created_by == actor_id:
        raise DrafterCannotApprove()
    outcome = OUTCOME_STATUS[decision.decision]
    assert_transition(application, outcome)
    now = timezone.now()
    if decision.decision == DecisionOutcome.ACCEPTED:
        if decision.offer_expires_at is None or decision.offer_expires_at <= now:
            raise ValidationError(
                {"offer_expires_at": "The offer has expired; return the decision for a new one."}
            )
        decision.seat_override_reason = _seat_override_reason(
            application.admission_campaign, seat_override_reason
        )

    standing = _standing_decision(application)
    if standing is not None:
        standing.status = DecisionStatus.SUPERSEDED
        standing.updated_by = actor_id
        standing.save(update_fields=["status", "updated_by", "updated_at"])
    if decision.decision == DecisionOutcome.WAITLISTED:
        kept = (
            standing.waitlist_position
            if standing is not None and standing.decision == DecisionOutcome.WAITLISTED
            else None
        )
        decision.waitlist_position = kept or _next_waitlist_place(application)

    decision.status = DecisionStatus.APPROVED
    decision.decided_by = actor_id
    decision.decided_at = now
    decision.updated_by = actor_id
    decision.save()
    move(application, outcome, actor_id)
    announce_outcome(decision)
    return Approved(decision, standing)


@transaction.atomic
def return_decision(
    *, decision: AdmissionDecision, comment: str, actor_id: uuid.UUID
) -> AdmissionDecision:
    """Send a pending decision back to its drafter; `comment` (required) says why.

    The application returns to `waitlisted` while an approved waitlist row stands, else
    to `under_review` (D7). One that has already left `decision_pending` (withdrawn)
    keeps its status: the return only closes the draft. The table has no column for
    the comment; the view records it on the audit entry.
    """
    if not (comment or "").strip():
        raise ValidationError({"comment": "Say why the decision is returned."})
    application = locked_application(decision.application_id)
    decision = locked_decision(decision.pk)
    assert_pending(decision)
    if application.status == ApplicationStatus.DECISION_PENDING:
        waitlisted = (
            AdmissionDecision.objects.alive()
            .filter(
                application=application,
                status=DecisionStatus.APPROVED,
                decision=DecisionOutcome.WAITLISTED,
            )
            .exists()
        )
        move(
            application,
            ApplicationStatus.WAITLISTED if waitlisted else ApplicationStatus.UNDER_REVIEW,
            actor_id,
        )
    decision.status = DecisionStatus.RETURNED
    decision.updated_by = actor_id
    decision.save(update_fields=["status", "updated_by", "updated_at"])
    return decision
