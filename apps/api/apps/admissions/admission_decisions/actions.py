"""What a decision row offers its viewer next, derived from the rules the services enforce.

Read by `AdmissionDecisionWithActionsSerializer`, so the queue shows exactly the actions the
services accept and never keeps a copy of the rules. Permission is the caller's to add.
"""

from __future__ import annotations

import uuid

from django.utils import timezone

from apps.admissions.admission_decisions.services.approve import OUTCOME_STATUS
from apps.admissions.applications.state import can_transition
from apps.admissions.models import (
    AdmissionDecision,
    ApplicationStatus,
    DecisionOutcome,
    DecisionStatus,
)


def allowed_actions(decision: AdmissionDecision, *, viewer_id: uuid.UUID | None) -> list[str]:
    """The colon-actions the decision admits for ``viewer_id``, in display order."""
    application = decision.application
    actions: list[str] = []
    if decision.status == DecisionStatus.PENDING_APPROVAL:
        # A decision with no recorded drafter fails closed, as `approve` does.
        if (
            decision.created_by is not None
            and decision.created_by != viewer_id
            and can_transition(application, OUTCOME_STATUS[decision.decision])
        ):
            actions.append("approve")
        actions.append("return")
        return actions
    standing_offer = (
        decision.status == DecisionStatus.APPROVED
        and decision.decision == DecisionOutcome.ACCEPTED
        and decision.enrolled_student_id is None
        and application.status == ApplicationStatus.ACCEPTED
    )
    if not standing_offer:
        return actions
    if decision.offer_confirmed_at is not None:
        actions.append("enroll")
    elif decision.offer_expires_at is not None and decision.offer_expires_at > timezone.now():
        actions.append("confirm_offer")
    return actions
