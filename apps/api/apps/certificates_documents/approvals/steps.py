"""Entering an approval step: find its person, or skip it (decision 7 of the module's plan).

A submission copies the step definitions only. The people are looked up here, when a step becomes
current, so a `reports_to` step goes to whoever manages the staff member at that moment.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator

from django.db.models import QuerySet
from django.utils import timezone

from apps.certificates_documents.approvals.eligibility import (
    APPROVE_KEY,
    assignee_refusal,
    step_refusal,
)
from apps.certificates_documents.models import (
    ApprovalStepDecision,
    CertificateApproval,
    GeneratedDocument,
)
from apps.staff_management.models import EmploymentStatus, Staff
from core.approvals.chain import STEP_REPORTS_TO, STEP_ROLE
from core.rbac.models import User, UserRole
from core.rbac.permissions import holders_of_permission, live_restricted_role_assignments

SKIPPED_NOTE = "Skipped: no one could decide this step."


def approve_key_holders(tenant_id: uuid.UUID) -> QuerySet[User]:
    """Users the approve routes let in; they refuse every student and guardian."""
    return (
        holders_of_permission(APPROVE_KEY, tenant_id=tenant_id)
        .exclude(pk__in=live_restricted_role_assignments().values("user_id"))
        .order_by("first_name", "last_name", "pk")
    )


def manager_user_id(document: GeneratedDocument) -> uuid.UUID | None:
    """The user of the staff member's manager now, read fresh; the manager must be employed."""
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
    return list(_who_can_decide(step, document))


def eligible_approvers(step: CertificateApproval, document: GeneratedDocument) -> list[User]:
    """Everyone ``step`` may be given to, whatever role it asks for."""
    return [
        user
        for user in approve_key_holders(document.tenant_id)
        if assignee_refusal(step, document, user.pk) is None
    ]


def enter_step(step: CertificateApproval, document: GeneratedDocument) -> bool:
    """Assign a `reports_to` step to the manager; skip any step nobody can decide."""
    if step.step_kind == STEP_REPORTS_TO and step.assignee_user_id is None:
        step.assignee_user_id = manager_user_id(document)
    if next(_who_can_decide(step, document), None) is not None:
        step.save(update_fields=["assignee_user_id", "updated_at"])
        return True
    if step.step_kind == STEP_REPORTS_TO:
        step.assignee_user_id = None
    step.decision = ApprovalStepDecision.SKIPPED
    step.decided_at = timezone.now()
    step.note = SKIPPED_NOTE
    step.save(update_fields=["decision", "decided_at", "note", "updated_at"])
    return False


def advance(document: GeneratedDocument) -> CertificateApproval | None:
    """Enter the waiting steps in order until somebody can decide one; None when nobody can."""
    for step in document.approvals.all():
        if step.decision == ApprovalStepDecision.PENDING and enter_step(step, document):
            return step
    return None


def _who_can_decide(step: CertificateApproval, document: GeneratedDocument) -> Iterator[uuid.UUID]:
    holders = approve_key_holders(document.tenant_id)
    if step.assignee_user_id is not None:
        holders = holders.filter(pk=step.assignee_user_id)
    elif step.step_kind == STEP_REPORTS_TO:
        return
    elif step.step_kind == STEP_ROLE:
        holders = holders.filter(
            pk__in=UserRole.objects.filter(
                role_id=step.assignee_role_id,
                deleted_at__isnull=True,
                role__deleted_at__isnull=True,
            ).values("user_id")
        )
    for user_id in holders.values_list("pk", flat=True):
        if step_refusal(step, document, user_id) is None:
            yield user_id
