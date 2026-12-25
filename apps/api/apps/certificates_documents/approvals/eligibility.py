"""Who may decide a step of a document's approval chain (decisions 6 and 7 of the module's plan).

Everyone in `preparer_ids` and the document's own subject are refused at every step, whatever its
kind and whoever assigned it, and one person decides at most one step.
"""

from __future__ import annotations

import uuid

from django.db.models import Exists, OuterRef, Prefetch, Q, QuerySet

from apps.certificates_documents.models import (
    ApprovalStepDecision,
    CertificateApproval,
    DocumentStatus,
    GeneratedDocument,
)
from core.approvals import approvers
from core.approvals.approvers import Approver
from core.approvals.chain import STEP_ANY, STEP_REPORTS_TO, STEP_ROLE
from core.rbac.models import RecordScope

APPROVE_KEY = "certificates.certificate.approve"

PREPARED_IT = "Someone who prepared this document cannot decide it."
OWN_DOCUMENT = "The person this document is about cannot decide it."
ALREADY_DECIDED = "One person cannot decide two steps of a document."
ASSIGNED_ELSEWHERE = "This step is assigned to someone else."
AWAITS_MANAGER = "This step waits for the staff member's manager."
NEEDS_ROLE = "This step waits for someone with another role."
NEEDS_SCOPE = "This approval permission does not reach the document's campus."


def approver_for(user_id: uuid.UUID) -> Approver:
    return approvers.approver_for(user_id, permission=APPROVE_KEY)


def alive_approvals() -> Prefetch:
    return Prefetch("approvals", queryset=CertificateApproval.objects.alive().order_by("level"))


def current_step(document: GeneratedDocument) -> CertificateApproval | None:
    """The first step still waiting, while the document is waiting for approval."""
    if document.status != DocumentStatus.PENDING_APPROVAL:
        return None
    waiting = [s for s in document.approvals.all() if s.decision == ApprovalStepDecision.PENDING]
    return min(waiting, key=lambda step: step.level, default=None)


def person_refusal(
    step: CertificateApproval, document: GeneratedDocument, user_id: uuid.UUID
) -> str | None:
    """Why this person may decide no step here, or not this one as well."""
    if user_id in document.preparer_ids:
        return PREPARED_IT
    subject = document.student or document.staff
    if subject is not None and subject.user_id == user_id:
        return OWN_DOCUMENT
    if any(s.approver_id == user_id for s in document.approvals.all() if s.pk != step.pk):
        return ALREADY_DECIDED
    return None


def step_refusal(
    step: CertificateApproval,
    document: GeneratedDocument,
    user_id: uuid.UUID,
    *,
    approver: Approver | None = None,
) -> str | None:
    """Why ``user_id`` may not decide ``step``; None when they may.

    A manager resolved for a `reports_to` step needs the approve key, but not this campus.
    """
    refusal = person_refusal(step, document, user_id)
    if refusal is not None:
        return refusal
    if step.assignee_user_id is not None and step.assignee_user_id != user_id:
        return ASSIGNED_ELSEWHERE
    if step.assignee_user_id is None and step.step_kind == STEP_REPORTS_TO:
        return AWAITS_MANAGER
    approver = approver or approver_for(user_id)
    if step.step_kind == STEP_REPORTS_TO and approver.approve_scopes:
        return None
    if (
        step.step_kind == STEP_ROLE
        and step.assignee_user_id is None
        and step.assignee_role_id not in approver.role_ids
    ):
        return NEEDS_ROLE
    return None if approver.reaches_campus(_campus_id(document)) else NEEDS_SCOPE


def assignee_refusal(
    step: CertificateApproval,
    document: GeneratedDocument,
    approver: Approver,
    *,
    manager_id: uuid.UUID | None,
) -> str | None:
    """Why ``step`` may not be given to ``approver``. They need not hold the step's role.

    ``manager_id`` is the manager a `reports_to` step goes to now (`steps.manager_user_id`). Their
    approve key may be for another campus, as when the step is entered.
    """
    refusal = person_refusal(step, document, approver.user_id)
    if refusal is not None:
        return refusal
    if approver.user_id == manager_id and approver.approve_scopes:
        return None
    return None if approver.reaches_campus(_campus_id(document)) else NEEDS_SCOPE


def decidable_documents(
    queryset: QuerySet[GeneratedDocument],
    user_id: uuid.UUID,
    *,
    approver: Approver | None = None,
) -> QuerySet[GeneratedDocument]:
    """The documents of ``queryset`` whose current step this user may decide.

    SQL narrows the rows and `step_refusal` confirms each, so the rule has one definition.
    """
    approver = approver or approver_for(user_id)
    if not approver.approve_scopes:
        return queryset.none()
    unassigned = Q(assignee_user_id__isnull=True) & (
        Q(step_kind=STEP_ANY) | Q(step_kind=STEP_ROLE, assignee_role_id__in=approver.role_ids)
    )
    if RecordScope.ALL not in approver.approve_scopes:
        campus_ids = [ref for ref in approver.approve_scopes.get(RecordScope.CAMPUS, ()) if ref]
        unassigned &= Q(generated_document__student__campus_id__in=campus_ids) | Q(
            generated_document__staff__campus_id__in=campus_ids
        )
    waiting = CertificateApproval.objects.alive().filter(decision=ApprovalStepDecision.PENDING)
    earlier = waiting.filter(
        generated_document=OuterRef("generated_document"), level__lt=OuterRef("level")
    )
    mine = waiting.filter(
        Q(assignee_user_id=user_id) | unassigned, generated_document=OuterRef("pk")
    ).exclude(Exists(earlier))
    candidates = (
        queryset.filter(Exists(mine), status=DocumentStatus.PENDING_APPROVAL)
        .select_related("student", "staff")
        .prefetch_related(None)
        .prefetch_related(alive_approvals())
        .defer("merge_data")
    )
    decidable = [
        document.pk
        for document in candidates
        if (step := current_step(document)) is not None
        and step_refusal(step, document, user_id, approver=approver) is None
    ]
    return queryset.filter(pk__in=decidable)


def _campus_id(document: GeneratedDocument) -> uuid.UUID | None:
    subject = document.student or document.staff
    return subject.campus_id if subject is not None else None
