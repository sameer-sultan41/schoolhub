"""Who may decide a step of a staff leave request (hr-leave.md §7, decisions 2 and 4).

`step_refusal` is the one rule. `staff_step_eligibility` is its predicate (`?awaiting_me`,
the notice recipients, the skip rule) and `assert_staff_step_eligibility` its raising form,
the `eligibility` callable `decide_leave_step` takes.

The rule, for the step that is current:

- the user is neither the subject's user nor the submitter, and decided no other step;
- a step with an assignee (a resolved `reports_to`, or one HR reassigned) is that person's;
- an unresolved `reports_to` step is no one's yet;
- a `role` step needs the role, and `role` and `any` steps need `hr.leave-request.approve`
  with a scope reaching the staff member's campus (`all`, or `campus` naming it). A
  reassigned `reports_to` step, like a resolved one, needs no key.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field

from django.db.models import Exists, OuterRef, Prefetch, Q, QuerySet

from apps.attendance.models import ApprovalDecision, LeaveApproval, LeaveRequest, LeaveStatus
from apps.hr_leave.settings.services import STEP_ANY, STEP_REPORTS_TO, STEP_ROLE
from apps.staff_management.models import Staff
from core.api.exceptions import DomainRuleViolation
from core.rbac.models import RecordScope, User, UserRole
from core.rbac.permissions import scopes_for

APPROVE_KEY = "hr.leave-request.approve"

OWN_OR_SUBMITTED = "An approver cannot decide their own leave request, or one they submitted (§11)."
ALREADY_DECIDED = "You have already decided a step of this request; the next needs someone else."
ASSIGNED_ELSEWHERE = "This step is assigned to someone else."
AWAITS_MANAGER = "This step waits for the staff member's manager."
NEEDS_ROLE = "This step needs a holder of its role."
NEEDS_SCOPE = (
    "This step needs hr.leave-request.approve with a scope that reaches the staff member's campus."
)


def subject_of(request: LeaveRequest) -> Staff:
    """The staff member a staff request is for; every request this module serves has one."""
    staff = request.staff
    if staff is None:
        raise ValueError(f"Leave request {request.pk} is not a staff request.")
    return staff


@dataclass(frozen=True)
class Approver:
    """What the rule reads about one user, loaded once (two queries, the first cached)."""

    user_id: uuid.UUID
    approve_scopes: dict[str, list[uuid.UUID | None]] = field(default_factory=dict)
    role_ids: frozenset[uuid.UUID] = frozenset()

    def reaches_campus(self, campus_id: uuid.UUID | None) -> bool:
        return scope_reaches_campus(self.approve_scopes, campus_id)


def scope_reaches_campus(
    scopes: dict[str, list[uuid.UUID | None]], campus_id: uuid.UUID | None
) -> bool:
    """Whether one key's scopes (`scopes_for`) reach a campus: `all`, or `campus` naming it."""
    if RecordScope.ALL in scopes:
        return True
    return campus_id is not None and campus_id in scopes.get(RecordScope.CAMPUS, ())


def approver_for(user_id: uuid.UUID) -> Approver:
    """The approve key's scopes and the live roles of an active user; nothing for any other."""
    user = User.objects.filter(pk=user_id, is_active=True, deleted_at__isnull=True).first()
    if user is None:
        return Approver(user_id)
    role_ids = UserRole.objects.filter(
        user_id=user_id, deleted_at__isnull=True, role__deleted_at__isnull=True
    ).values_list("role_id", flat=True)
    return Approver(user_id, scopes_for(user, APPROVE_KEY), frozenset(role_ids))


def step_refusal(
    step: LeaveApproval,
    request: LeaveRequest,
    user_id: uuid.UUID,
    *,
    approver: Approver | None = None,
) -> str | None:
    """Why ``user_id`` may not decide ``step`` now; None when they may.

    Reads ``request.approvals.all()``, so a caller looping over requests prefetches them.
    """
    staff = subject_of(request)
    if user_id in (request.submitted_by, staff.user_id):
        return OWN_OR_SUBMITTED
    if any(
        other.approver_id == user_id for other in request.approvals.all() if other.pk != step.pk
    ):
        return ALREADY_DECIDED
    if step.assignee_user_id is not None:
        if step.assignee_user_id != user_id:
            return ASSIGNED_ELSEWHERE
        if step.step_kind == STEP_REPORTS_TO:
            return None
    elif step.step_kind == STEP_REPORTS_TO:
        return AWAITS_MANAGER
    approver = approver or approver_for(user_id)
    if (
        step.step_kind == STEP_ROLE
        and step.assignee_user_id is None
        and step.assignee_role_id not in approver.role_ids
    ):
        return NEEDS_ROLE
    if not approver.reaches_campus(staff.campus_id):
        return NEEDS_SCOPE
    return None


def staff_step_eligibility(
    step: LeaveApproval,
    request: LeaveRequest,
    user_id: uuid.UUID,
    *,
    approver: Approver | None = None,
) -> bool:
    """Whether ``user_id`` may decide ``step`` now."""
    return step_refusal(step, request, user_id, approver=approver) is None


def assert_staff_step_eligibility(
    step: LeaveApproval, request: LeaveRequest, user_id: uuid.UUID
) -> None:
    """The raising form, for `decide_leave_step(eligibility=...)`."""
    reason = step_refusal(step, request, user_id)
    if reason is not None:
        raise DomainRuleViolation({"approver_id": reason})


def alive_approvals() -> Prefetch:
    """The chain, live rows in level order, for a loop that reads `request.approvals.all()`."""
    return Prefetch("approvals", queryset=LeaveApproval.objects.alive().order_by("level"))


def current_step(request: LeaveRequest) -> LeaveApproval | None:
    """The pending step the pointer is on, from the prefetched chain."""
    return next(
        (
            step
            for step in request.approvals.all()
            if step.level == request.current_approval_level
            and step.decision == ApprovalDecision.PENDING
        ),
        None,
    )


def decidable_request_ids(queryset: QuerySet[LeaveRequest], user_id: uuid.UUID) -> list[uuid.UUID]:
    """The requests in ``queryset`` whose current step ``user_id`` may decide now.

    Narrowed in SQL to a pending current step assigned to the user, or, when their approve
    key reaches the staff member's campus, of one of their roles or of kind `any`; then each
    is checked against the rule. One query and one prefetch.
    """
    approver = approver_for(user_id)
    mine = Q(assignee_user_id=user_id)
    scopes = approver.approve_scopes
    keyed = Q(assignee_role_id__in=approver.role_ids) | Q(step_kind=STEP_ANY)
    if RecordScope.ALL in scopes:
        mine |= keyed
    else:
        campus_ids = [ref for ref in scopes.get(RecordScope.CAMPUS, ()) if ref]
        if campus_ids:
            mine |= keyed & Q(leave_request__staff__campus_id__in=campus_ids)
    candidate_step = LeaveApproval.objects.alive().filter(
        mine,
        leave_request=OuterRef("pk"),
        level=OuterRef("current_approval_level"),
        decision=ApprovalDecision.PENDING,
    )
    candidates: Iterable[LeaveRequest] = (
        queryset.filter(Exists(candidate_step), status=LeaveStatus.PENDING)
        .select_related("staff")
        .prefetch_related(None)  # the caller's queryset may carry its own approvals prefetch
        .prefetch_related(alive_approvals())
    )
    decidable = []
    for request in candidates:
        step = current_step(request)
        if step is not None and staff_step_eligibility(step, request, user_id, approver=approver):
            decidable.append(request.pk)
    return decidable
