"""Entering an approval step: find its person, or skip it (decision 7 of the module's plan).

A submission copies the step definitions only. The people are looked up here, when a step becomes
current, so a `reports_to` step goes to whoever manages the staff member at that moment.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator

from django.utils import timezone

from apps.certificates_documents.approvals.directory import ApproverDirectory
from apps.certificates_documents.approvals.eligibility import assignee_refusal, step_refusal
from apps.certificates_documents.models import (
    ApprovalStepDecision,
    CertificateApproval,
    GeneratedDocument,
)
from apps.staff_management.models import EmploymentStatus, Staff
from core.approvals.chain import STEP_REPORTS_TO
from core.rbac.models import User

SKIPPED_NOTE = "Skipped: no one could decide this step."


def was_closed(step: CertificateApproval) -> bool:
    """Whether a rejection or a cancellation ended ``step`` before anybody could decide it."""
    return step.decision == ApprovalStepDecision.SKIPPED and step.note != SKIPPED_NOTE


def skipped_levels(document: GeneratedDocument) -> list[int]:
    """Levels passed over because nobody could decide them, not those closed with the document."""
    return [
        step.level
        for step in document.approvals.all()
        if step.decision == ApprovalStepDecision.SKIPPED and not was_closed(step)
    ]


def manager_user_id(step: CertificateApproval, document: GeneratedDocument) -> uuid.UUID | None:
    """The user a `reports_to` step goes to now: the staff member's manager, who must be employed.

    Read fresh; None for any other kind of step.
    """
    if step.step_kind != STEP_REPORTS_TO:
        return None
    manager_id = (
        Staff.objects.alive().filter(pk=document.staff_id).values_list("reports_to_id", flat=True)
    ).first()
    if manager_id is None:
        return None
    return (
        Staff.objects.alive()
        .filter(pk=manager_id, employment_status=EmploymentStatus.ACTIVE)
        .values_list("user_id", flat=True)
        .first()
    )


def eligible_user_ids(step: CertificateApproval, document: GeneratedDocument) -> list[uuid.UUID]:
    """Everyone who can decide ``step`` now."""
    return list(_who_can_decide(step, document, ApproverDirectory(document.tenant_id)))


def can_be_decided(
    step: CertificateApproval, document: GeneratedDocument, directory: ApproverDirectory
) -> bool:
    return next(_who_can_decide(step, document, directory), None) is not None


def eligible_approvers(step: CertificateApproval, document: GeneratedDocument) -> list[User]:
    """Everyone ``step`` may be given to, whatever role it asks for."""
    directory = ApproverDirectory(document.tenant_id)
    manager_id = manager_user_id(step, document)
    return [
        user
        for user in directory.holders.values()
        if assignee_refusal(step, document, directory.approver(user.pk), manager_id=manager_id)
        is None
    ]


def enter_step(
    step: CertificateApproval, document: GeneratedDocument, directory: ApproverDirectory
) -> bool:
    """Assign a `reports_to` step to the manager; skip any step nobody can decide."""
    if step.assignee_user_id is None:
        step.assignee_user_id = manager_user_id(step, document)
    if can_be_decided(step, document, directory):
        step.save(update_fields=["assignee_user_id", "updated_at"])
        return True
    if step.step_kind == STEP_REPORTS_TO:
        step.assignee_user_id = None
    step.decision = ApprovalStepDecision.SKIPPED
    step.decided_at = timezone.now()
    step.note = SKIPPED_NOTE
    step.save(update_fields=["decision", "decided_at", "note", "updated_at"])
    return False


def advance(
    document: GeneratedDocument, directory: ApproverDirectory
) -> CertificateApproval | None:
    """Enter the waiting steps in order until somebody can decide one; None when nobody can."""
    for step in document.approvals.all():
        if step.decision == ApprovalStepDecision.PENDING and enter_step(step, document, directory):
            return step
    return None


def _who_can_decide(
    step: CertificateApproval, document: GeneratedDocument, directory: ApproverDirectory
) -> Iterator[uuid.UUID]:
    for user_id in directory.holders:
        if step_refusal(step, document, user_id, approver=directory.approver(user_id)) is None:
            yield user_id
