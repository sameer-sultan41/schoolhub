"""What the application detail offers next, derived from the D8 matrix and the completeness rules.

Read by `ApplicationDetailSerializer`, so the dashboard shows exactly the actions the services
accept and never keeps a copy of the matrix. Permission is the caller's to add.
"""

from __future__ import annotations

import datetime

from apps.admissions.applications import services
from apps.admissions.applications.state import can_transition
from apps.admissions.models import Application, ApplicationStatus

S = ApplicationStatus


def allowed_actions(application: Application) -> list[str]:
    """The colon-actions and writes the current status admits, in display order."""
    actions: list[str] = []
    if application.status in services.EDITABLE_STATUSES:
        actions.append("edit")
    if can_transition(application, S.SUBMITTED):
        actions.append("submit")
    if application.status in services.REVIEW_SOURCES:
        actions.append("review")
    if can_transition(application, S.DECISION_PENDING) and application.status != S.DECISION_PENDING:
        actions.append("draft_decision")
    if can_transition(application, S.WITHDRAWN):
        actions.append("withdraw")
    # `:reissue-token` has no status check: a family that lost its link may need one at any stage.
    actions.append("reissue_token")
    return actions


def submit_requires_override(application: Application, *, on: datetime.date) -> bool:
    """Whether submitting needs `admissions.campaign.update` and a reason: a draft whose campaign
    is outside its window but is one an override can reopen (open or closed, not deleted)."""
    campaign = application.admission_campaign
    return (
        application.status == S.DRAFT
        and services.needs_late_override(campaign, on=on)
        and campaign.deleted_at is None
        and campaign.status in services.LATE_OVERRIDE_STATUSES
    )
