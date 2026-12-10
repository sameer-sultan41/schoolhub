"""Entering an approval step: resolve its person, or skip it (hr-leave.md §7, decisions 2 and 3).

A request copies only the step definitions (`step_kind`, `assignee_role_id`) at submission,
so a policy edit never changes it. The person is resolved here, when the step becomes current:
a `reports_to` step takes the subject's manager *now*, so a manager change before then is
followed. A step nobody may decide is written `skipped` and the pointer moves on; when every
step of a new request skips, it falls to one `any` step.
"""

from __future__ import annotations

import uuid

from django.utils import timezone

from apps.attendance.models import ApprovalDecision, LeaveApproval, LeaveRequest
from apps.attendance.services import move_to_next_pending_step
from apps.hr_leave.leave_requests.eligibility import (
    APPROVE_KEY,
    alive_approvals,
    staff_step_eligibility,
    subject_of,
)
from apps.hr_leave.settings.services import STEP_ANY, STEP_REPORTS_TO, STEP_ROLE
from apps.staff_management.models import EmploymentStatus, Staff
from core.rbac.models import User, UserRole
from core.rbac.permissions import holders_of_permission

SKIPPED_NOTE = "Skipped: no one could decide this step."


def manager_user_id(request: LeaveRequest) -> uuid.UUID | None:
    """The user of the subject's current manager, when that manager is active and signs in.

    Read fresh, not from ``request.staff``: the manager may have changed since it was loaded.
    """
    manager_id = (
        Staff.objects.alive().filter(pk=request.staff_id).values_list("reports_to_id", flat=True)
    ).first()
    if manager_id is None:
        return None
    user_id = (
        Staff.objects.alive()
        .filter(pk=manager_id, employment_status=EmploymentStatus.ACTIVE, user_id__isnull=False)
        .values_list("user_id", flat=True)
        .first()
    )
    if user_id is None:
        return None
    active = User.objects.filter(
        pk=user_id, tenant_id=request.tenant_id, is_active=True, deleted_at__isnull=True
    ).exists()
    return user_id if active else None


def eligible_user_ids(step: LeaveApproval, request: LeaveRequest) -> list[uuid.UUID]:
    """Everyone who may decide ``step`` now (`eligibility.staff_step_eligibility`)."""
    if step.assignee_user_id is not None:
        candidates = [step.assignee_user_id]
    elif step.step_kind == STEP_REPORTS_TO:
        return []
    else:
        holders = holders_of_permission(APPROVE_KEY, tenant_id=request.tenant_id)
        if step.step_kind == STEP_ROLE:
            holders = holders.filter(
                pk__in=UserRole.objects.filter(
                    role_id=step.assignee_role_id,
                    deleted_at__isnull=True,
                    role__deleted_at__isnull=True,
                ).values("user_id")
            )
        candidates = list(holders.order_by("pk").values_list("pk", flat=True))
    # One fresh read of the chain for every candidate, rather than one per candidate; the
    # caller's instance keeps no prefetch that a later step write would leave stale.
    fresh = (
        LeaveRequest.objects.select_related("staff")
        .prefetch_related(alive_approvals())
        .get(pk=request.pk)
    )
    return [user_id for user_id in candidates if staff_step_eligibility(step, fresh, user_id)]


def on_step_current(step: LeaveApproval, request: LeaveRequest) -> None:
    """Decision 3, for the step the pointer just moved onto.

    A `reports_to` step takes the manager's user as its assignee, unless the manager is the
    subject or the submitter. Then the step is skipped if no one may decide it: no manager, a
    role with no holder in scope but the subject, or an only candidate who decided an earlier
    step.
    """
    if step.step_kind == STEP_REPORTS_TO and step.assignee_user_id is None:
        manager = manager_user_id(request)
        excluded = (subject_of(request).user_id, request.submitted_by)
        if manager is not None and manager not in excluded:
            step.assignee_user_id = manager
            step.save(update_fields=["assignee_user_id", "updated_at"])
    if not eligible_user_ids(step, request):
        step.decision = ApprovalDecision.SKIPPED
        step.decided_at = timezone.now()
        step.note = SKIPPED_NOTE
        step.save(update_fields=["decision", "decided_at", "note", "updated_at"])


def enter_first_step(request: LeaveRequest) -> LeaveApproval:
    """Point a new request at its first step that someone may decide, and save the pointer.

    When every step skips, one `any` step is added after them (decision 3) and left pending
    even if no one may decide it yet: HR is told (`hr.leave-unassigned`), and its `:reassign`
    or `:decide-as-admin` clears it.
    """
    request.current_approval_level = 0
    step = move_to_next_pending_step(request=request, on_step_current=on_step_current)
    if step is None:
        last = request.approvals.alive().order_by("-level").values_list("level", flat=True)
        level = (last.first() or 0) + 1
        step = LeaveApproval.objects.create(
            tenant_id=request.tenant_id,
            leave_request=request,
            level=level,
            required_permission=APPROVE_KEY,
            step_kind=STEP_ANY,
            created_by=request.submitted_by,
            updated_by=request.submitted_by,
        )
        request.current_approval_level = level
    request.save(update_fields=["current_approval_level", "updated_at"])
    return step
