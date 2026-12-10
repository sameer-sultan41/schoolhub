"""The application state machine (D8): the only edges an application may move along.

Every status change goes through `assert_transition`, so a move the matrix does not
list is a 409 `invalid_transition` wherever it is attempted. An interview is not
required before a decision.
"""

from __future__ import annotations

from apps.admissions.models import Application, ApplicationStatus
from core.api.exceptions import Conflict

S = ApplicationStatus

ALLOWED_TRANSITIONS: dict[str, frozenset[str]] = {
    S.DRAFT: frozenset({S.SUBMITTED, S.WITHDRAWN}),
    S.SUBMITTED: frozenset({S.UNDER_REVIEW, S.WITHDRAWN}),
    S.UNDER_REVIEW: frozenset(
        {S.DOCUMENTS_PENDING, S.INTERVIEW_SCHEDULED, S.DECISION_PENDING, S.WITHDRAWN}
    ),
    S.DOCUMENTS_PENDING: frozenset({S.UNDER_REVIEW, S.WITHDRAWN}),
    # Back to review when the interview is completed, cancelled or a no-show.
    S.INTERVIEW_SCHEDULED: frozenset({S.UNDER_REVIEW, S.WITHDRAWN}),
    # Back to review when the draft decision is returned.
    S.DECISION_PENDING: frozenset(
        {S.UNDER_REVIEW, S.ACCEPTED, S.REJECTED, S.WAITLISTED, S.WITHDRAWN}
    ),
    S.WAITLISTED: frozenset({S.DECISION_PENDING, S.WITHDRAWN}),
    S.ACCEPTED: frozenset({S.ENROLLED, S.OFFER_LAPSED, S.WITHDRAWN}),
    S.REJECTED: frozenset(),
    S.WITHDRAWN: frozenset(),
    S.ENROLLED: frozenset(),
    S.OFFER_LAPSED: frozenset(),
}

#: No edge leaves these.
TERMINAL_STATUSES = frozenset(s for s, targets in ALLOWED_TRANSITIONS.items() if not targets)


class InvalidTransition(Conflict):
    default_detail = "The application cannot move to that status from its current one."
    default_code = "invalid_transition"


def can_transition(application: Application, to: str) -> bool:
    return to in ALLOWED_TRANSITIONS.get(application.status, frozenset())


def assert_transition(application: Application, to: str) -> None:
    """409 `invalid_transition` unless D8 allows ``application.status`` → ``to``."""
    if not can_transition(application, to):
        raise InvalidTransition(f"An application that is {application.status} cannot move to {to}.")
