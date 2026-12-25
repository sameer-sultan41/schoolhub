"""Staff leave requests: submit, decide, cancel, revoke, reassign (hr-leave.md §7, §11).

The request rows and the register belong to attendance, so every write goes through
`apps.attendance.services` (ADR-0013); this module adds what hr owns: the policy checks, the
approval chain's people (`steps`, `eligibility`) and the balance counters.

**Locks (decision 7).** Every function here takes `staff_leave_lock(staff_id)` first, inside
its own transaction, then locks the balance row (`lock_balance`) and writes the counters as
`F()` expressions. The counters move against `request.leave_balance`, the row the request was
filed against, so a policy change or a department transfer while it is pending releases the
hold on the same row:

- approve (the last step): `pending -> used`;
- reject: release `pending`;
- cancel or revoke: release `pending`, or `used` when it was approved;
- `:reassign` moves no counter.

**Late resolution (decision 8, ruling 29).** When that balance's year has ended, the move is
followed by `close_year_for_balance` in the same transaction, so the next year's carry is
recomputed. If the close fails, the decision fails with it and can be retried.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from decimal import Decimal

from django.db import transaction
from django.db.models import Exists, F, OuterRef, Q, QuerySet
from django.http import Http404
from django.utils import timezone
from rest_framework.exceptions import APIException

from apps.attendance.models import (
    ApprovalDecision,
    LeaveBalance,
    LeaveRequest,
    LeaveStatus,
    LeaveType,
    RequesterType,
)
from apps.attendance.services import (
    LeaveStepDef,
    RevokedLeave,
    assert_no_overlapping_leave,
    assert_step_level,
    cancel_leave_request,
    create_leave_request,
    decide_leave_step,
    leave_days_between,
    revoke_leave_request,
)
from apps.hr_leave import notifications, uploads
from apps.hr_leave.leave_balances.services import available_days, get_or_open_balance, lock_balance
from apps.hr_leave.leave_balances.year_close import close_year_for_balance
from apps.hr_leave.leave_policies.chain import effective_chain
from apps.hr_leave.leave_policies.services import resolve_policy
from apps.hr_leave.leave_requests import steps
from apps.hr_leave.leave_requests.eligibility import (
    APPROVE_KEY,
    assert_staff_step_eligibility,
    decidable_request_ids,
    step_refusal,
    subject_of,
)
from apps.hr_leave.leave_year import leave_year_for
from apps.hr_leave.locks import staff_leave_lock
from apps.staff_management.models import EmploymentStatus, Staff
from core.api.exceptions import Conflict, DomainRuleViolation
from core.approvals.approvers import scope_reaches_campus
from core.files.models import File, FileStatus
from core.files.services import assert_file_usable, get_download_url
from core.rbac.models import User
from core.rbac.permissions import (
    ScopeKwargs,
    effective_permission_keys,
    holders_of_permission,
    scope_queryset,
    scopes_for,
)

CREATE_KEY = "hr.leave-request.create"
VIEW_KEY = "hr.leave-request.view"
UPDATE_KEY = "hr.leave-request.update"
MANAGE_KEY = "hr.leave-request.manage"

REASON_MAX_LENGTH = 500
BULK_APPROVE_MAX = 50

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Who sees what (decision 12)
# ---------------------------------------------------------------------------


def staff_requests() -> QuerySet[LeaveRequest]:
    """Every live staff request of the bound school, unscoped."""
    return LeaveRequest.objects.alive().filter(requester_type=RequesterType.STAFF)


def visible_requests(
    user, *, scope: ScopeKwargs, ids: list[uuid.UUID] | None = None
) -> QuerySet[LeaveRequest]:
    """The one set every read and action resolves its row through; outside it is a 404.

    The union of the caller's own requests, the requests whose current step they may decide
    now, and, for a holder of `hr.leave-request.view`, that key's role scope over the staff
    member's campus. Never `.create`'s scope, which defaults to `all` for every staff role.
    ``ids`` narrows it (and the decidable check) to those rows, for a detail route or a bulk
    action.
    """
    base = staff_requests()
    if ids is not None:
        base = base.filter(pk__in=ids)
    visible = Q(staff__user_id=user.pk)
    if VIEW_KEY in effective_permission_keys(user):
        viewed = scope_queryset(base, user, permission=VIEW_KEY, **scope)
        if viewed is base:
            return base  # held at `all`: nothing to narrow
        visible |= Q(Exists(viewed.filter(pk=OuterRef("pk"))))
    decidable = decidable_request_ids(base, user.pk)
    if decidable:
        visible |= Q(pk__in=decidable)
    return base.filter(visible)


# ---------------------------------------------------------------------------
# Submit
# ---------------------------------------------------------------------------


def own_staff(user) -> Staff:
    """The caller's own live staff record; a 422 when their account has none."""
    staff = Staff.objects.alive().filter(user_id=user.pk).first()
    if staff is None:
        raise DomainRuleViolation(
            {"staff_id": "Your account has no staff record, so there is no one to file leave for."}
        )
    return staff


def assert_may_file_for(*, user, staff: Staff) -> None:
    """On-behalf filing needs `hr.leave-request.manage` with a scope reaching the person.

    A person outside that scope is a 404, as a foreign row is (ADR-0004).
    """
    reachable = scope_queryset(
        Staff.objects.alive().filter(pk=staff.pk),
        user,
        permission=MANAGE_KEY,
        campus_field="campus_id",
    )
    if not reachable.exists():
        raise Http404("No such staff member.")


def submit_staff_leave(
    *,
    staff: Staff,
    leave_type: LeaveType,
    start_date: datetime.date,
    end_date: datetime.date,
    day_part: str,
    reason: str,
    attachment_file,
    requesting_user,
    on_behalf: bool,
    today: datetime.date,
) -> LeaveRequest:
    """§7.1's policy checks, the hold on the balance, the chain, and step 1 entered.

    The checks run under the staff member's lock, in this order, each a 422 naming its field:
    the type, the policy, one leave year, overlap, a working day at least, the type's longest
    run, the notice period (HR filing on someone's behalf may file late or for past days), the
    attachment, and for a paid type the available balance. The caller (the view) has already
    checked that an on-behalf filer holds `hr.leave-request.manage` for the person. ``today``
    is the school's date (`Tenant.local_date`).
    """
    with transaction.atomic():
        staff_leave_lock(staff.pk)
        if not leave_type.allows_staff:
            raise DomainRuleViolation(
                {"leave_type_id": f"'{leave_type.name}' is not a leave type staff may request."}
            )
        if not leave_type.is_active:
            raise DomainRuleViolation(
                {"leave_type_id": f"'{leave_type.name}' is no longer offered."}
            )
        if end_date < start_date:
            raise DomainRuleViolation({"end_date": "Leave cannot end before it starts."})

        policy = resolve_policy(staff=staff, leave_type=leave_type, on=start_date)

        year = leave_year_for(start_date)
        if end_date > year.end:
            raise DomainRuleViolation(
                {
                    "end_date": (
                        f"A request must fall inside one leave year, and this one ends on "
                        f"{year.end.isoformat()}. Split the request at that date."
                    )
                }
            )

        assert_no_overlapping_leave(staff=staff, start=start_date, end=end_date)

        days = leave_days_between(
            start_date, end_date, day_part=day_part, campus_id=staff.campus_id
        )
        if days <= 0:
            raise DomainRuleViolation(
                {"start_date": "Those dates are all holidays or non-working days for this school."}
            )
        if leave_type.max_consecutive_days is not None and days > leave_type.max_consecutive_days:
            raise DomainRuleViolation(
                {
                    "end_date": (
                        f"'{leave_type.name}' allows at most "
                        f"{leave_type.max_consecutive_days} consecutive days."
                    )
                }
            )

        if not on_behalf:
            _assert_notice(start_date, policy.min_notice_days, today)

        if leave_type.requires_attachment and attachment_file is None:
            raise DomainRuleViolation(
                {"attachment_file_id": f"'{leave_type.name}' requires a supporting document."}
            )
        if attachment_file is not None:
            # Only one's own upload of the staff purpose: on behalf, the HR filer's.
            assert_file_usable(
                file=attachment_file,
                purpose=uploads.STAFF_LEAVE_ATTACHMENT.key,
                uploaded_by=requesting_user.pk,
                field="attachment_file_id",
            )

        balance = get_or_open_balance(
            staff=staff, leave_type=leave_type, year=year, actor_id=requesting_user.pk, as_of=today
        )
        if leave_type.is_paid and available_days(balance) < days:
            raise DomainRuleViolation(
                {
                    "leave_type_id": (
                        f"Only {available_days(balance)} day(s) of '{leave_type.name}' are "
                        f"available; this request needs {days}."
                    )
                }
            )
        _move(balance.pk, pending=days, actor_id=requesting_user.pk)

        request = create_leave_request(
            subject=staff,
            leave_type=leave_type,
            start_date=start_date,
            end_date=end_date,
            day_part=day_part,
            reason=reason,
            attachment_file=attachment_file,
            submitted_by=requesting_user.pk,
            steps=[
                LeaveStepDef(
                    level=index,
                    required_permission=APPROVE_KEY,
                    step_kind=step["kind"],
                    assignee_role_id=step.get("role_id"),
                )
                for index, step in enumerate(effective_chain(policy), start=1)
            ],
            leave_balance=balance,
        )
        step = steps.enter_first_step(request)
        _notify_step(request, step)
    return request


def _assert_notice(start_date: datetime.date, notice_days: int, today: datetime.date) -> None:
    if start_date < today:
        raise DomainRuleViolation(
            {"start_date": "Leave cannot start in the past; ask HR to file it for you."}
        )
    if (start_date - today).days < notice_days:
        raise DomainRuleViolation(
            {"start_date": f"This leave needs {notice_days} day(s) of notice."}
        )


def staff_leave_attachment_download_url(request: LeaveRequest) -> str:
    """A signed link to the request's document; 404 when there is no ready staff-purpose file.

    The caller found ``request`` through the visible set, so who may read is settled.
    """
    file = (
        File.objects.alive()
        .filter(
            pk=request.attachment_file_id,
            purpose=uploads.STAFF_LEAVE_ATTACHMENT.key,
            status=FileStatus.READY,
        )
        .first()
    )
    if file is None:
        raise Http404("No such attachment.")
    return get_download_url(file)


# ---------------------------------------------------------------------------
# Decide, cancel, revoke, reassign
# ---------------------------------------------------------------------------


def _hr_override(step, request, user_id) -> None:
    """`:decide-as-admin` decides any step kind. `decide_leave_step` still refuses the
    subject, the submitter and a second step by one person."""


def decide_staff_leave(
    *,
    request: LeaveRequest,
    approve: bool,
    actor_id: uuid.UUID,
    note: str | None,
    today: datetime.date,
    level: int,
    as_admin=False,
) -> LeaveRequest:
    """Decide the current step; on the last approval or a rejection, move the counters.

    ``level`` is the step the caller saw; a request that has moved on is a 409. ``as_admin``
    is HR's `:decide-as-admin`: the step's own rule is not applied, and the caller has checked
    `hr.leave-request.manage` for the row. ``today`` is the school's date.
    """
    with transaction.atomic():
        staff_leave_lock(subject_of(request).pk)
        decided = decide_leave_step(
            request=request,
            approve=approve,
            approver_id=actor_id,
            note=note,
            eligibility=_hr_override if as_admin else assert_staff_step_eligibility,
            on_step_current=steps.on_step_current,
            expected_level=level,
        )
        _settle(decided, previous_status=LeaveStatus.PENDING, actor_id=actor_id, today=today)
        if decided.status == LeaveStatus.PENDING:
            _notify_step_decided(decided, actor_id=actor_id)
            step = decided.approvals.alive().get(level=decided.current_approval_level)
            _notify_step(decided, step)
        else:
            _notify_decided(decided)
    return decided


def cancel_staff_leave(
    *, request: LeaveRequest, actor_id: uuid.UUID, today: datetime.date
) -> LeaveRequest:
    """Withdraw a request before it starts (§6); the hold or the usage is released."""
    with transaction.atomic():
        staff_leave_lock(subject_of(request).pk)
        previous = LeaveRequest.objects.values_list("status", flat=True).get(pk=request.pk)
        cancelled = cancel_leave_request(request=request, actor_id=actor_id)
        _settle(cancelled, previous_status=previous, actor_id=actor_id, today=today)
    return cancelled


def revoke_staff_leave(
    *, request: LeaveRequest, actor_id: uuid.UUID, reason: str, today: datetime.date
) -> RevokedLeave:
    """HR undoes a request, after its start too (decision 9); never on one's own request."""
    with transaction.atomic():
        staff = subject_of(request)
        staff_leave_lock(staff.pk)
        if staff.user_id == actor_id:
            raise DomainRuleViolation({"reason": "You cannot revoke your own leave request."})
        revoked = revoke_leave_request(request=request, actor_id=actor_id, reason=reason)
        _settle(
            revoked.request,
            previous_status=revoked.previous_status,
            actor_id=actor_id,
            today=today,
        )
    return revoked


def reassign_step(
    *, request: LeaveRequest, actor_id: uuid.UUID, assignee_user_id: uuid.UUID, level: int
) -> LeaveRequest:
    """HR points the current step at another person (decision 4); no counter moves.

    ``level`` is the step HR saw; a request that has moved on is a 409.

    The way out when an assignee leaves or is deactivated mid-step. The new assignee is held
    to the step's rule (not the subject or the submitter, no second step, and for a `role` or
    `any` step the approve key reaching the campus), and must be an active user with an
    active staff record: a guardian or student account never decides staff leave.
    """
    with transaction.atomic():
        staff = subject_of(request)
        staff_leave_lock(staff.pk)
        request = LeaveRequest.objects.select_for_update().get(pk=request.pk)
        if request.status != LeaveStatus.PENDING:
            raise Conflict(f"This request was already {request.status}.")
        assert_step_level(request=request, expected_level=level)
        if staff.user_id == actor_id:
            raise DomainRuleViolation(
                {"assignee_user_id": "You cannot reassign your own leave request."}
            )
        step = (
            request.approvals.alive()
            .filter(level=request.current_approval_level, decision=ApprovalDecision.PENDING)
            .first()
        )
        if step is None:
            raise Conflict("This request has no pending approval step.")
        is_active_user = User.objects.filter(
            pk=assignee_user_id,
            tenant_id=request.tenant_id,
            is_active=True,
            deleted_at__isnull=True,
        ).exists()
        is_staff = (
            Staff.objects.alive()
            .filter(user_id=assignee_user_id, employment_status=EmploymentStatus.ACTIVE)
            .exists()
        )
        if not (is_active_user and is_staff):
            raise DomainRuleViolation(
                {"assignee_user_id": "Choose an active staff member of this school."}
            )
        step.assignee_user_id = assignee_user_id
        refusal = step_refusal(step, request, assignee_user_id)
        if refusal is not None:
            raise DomainRuleViolation({"assignee_user_id": refusal})
        step.updated_by = actor_id
        step.save(update_fields=["assignee_user_id", "updated_by", "updated_at"])
        _notify_step(request, step)
    return request


def bulk_approve(
    *,
    requests: list[LeaveRequest],
    levels: dict[uuid.UUID, int],
    actor_id: uuid.UUID,
    note: str | None,
    today: datetime.date,
) -> list[dict]:
    """Approve each request's current step, one savepoint each, in `staff_id` order.

    Sorted before any lock is taken, so two bulk approvals over overlapping staff cannot
    deadlock (decision 7). Each item is decided by the step rule at the level in ``levels``
    (the step the user saw); a refusal, a stale level or a failure is that item's outcome and
    the rest still run.
    """
    outcomes = []
    for request in sorted(requests, key=lambda row: (row.staff_id, row.pk)):
        try:
            with transaction.atomic():
                decided = decide_staff_leave(
                    request=request,
                    approve=True,
                    actor_id=actor_id,
                    note=note,
                    today=today,
                    level=levels[request.pk],
                )
        except APIException as exc:
            outcomes.append(_outcome(request.pk, "refused", exc.default_code, _message(exc)))
            continue
        except Exception:
            logger.exception("bulk approve failed for staff leave request %s", request.pk)
            outcomes.append(
                _outcome(request.pk, "failed", "server_error", "This request could not be decided.")
            )
            continue
        outcomes.append(_outcome(request.pk, decided.status, None, None))
    return outcomes


def _outcome(pk, outcome: str, code: str | None, message: str | None) -> dict:
    return {"id": pk, "outcome": outcome, "code": code, "message": message}


def _message(exc: APIException) -> str:
    """The first human-readable line of an API error's detail."""
    detail: object = exc.detail
    while isinstance(detail, dict | list) and detail:
        detail = next(iter(detail.values())) if isinstance(detail, dict) else detail[0]
    return str(detail) if detail else str(exc.default_detail)


# ---------------------------------------------------------------------------
# Counters
# ---------------------------------------------------------------------------


def _move(
    balance_id: uuid.UUID,
    *,
    pending: Decimal = Decimal(0),
    used: Decimal = Decimal(0),
    actor_id: uuid.UUID | None,
) -> None:
    LeaveBalance.objects.filter(pk=balance_id).update(
        pending_days=F("pending_days") + pending,
        used_days=F("used_days") + used,
        updated_by=actor_id,
        updated_at=timezone.now(),
    )


def _settle(
    request: LeaveRequest, *, previous_status: str, actor_id: uuid.UUID, today: datetime.date
) -> None:
    """Move the request's days between the balance counters for this status change.

    Then re-runs close for the balance when its year has already ended on ``today``, the
    school's date (late resolution). The caller holds the staff member's lock inside a
    transaction.
    """
    if request.leave_balance_id is None:
        return
    days = request.days_count
    status = request.status
    pending = used = Decimal(0)
    if previous_status == LeaveStatus.PENDING and status == LeaveStatus.APPROVED:
        pending, used = -days, days
    elif previous_status == LeaveStatus.PENDING and status in (
        LeaveStatus.REJECTED,
        LeaveStatus.CANCELLED,
    ):
        pending = -days
    elif previous_status == LeaveStatus.APPROVED and status == LeaveStatus.CANCELLED:
        used = -days
    else:
        return
    balance = lock_balance(request.leave_balance_id)
    _move(balance.pk, pending=pending, used=used, actor_id=actor_id)
    if balance.period_end < today:
        balance.refresh_from_db()
        close_year_for_balance(balance=balance, actor_id=actor_id, today=today)


# ---------------------------------------------------------------------------
# Notices (§12). Never fail the decision: a template problem is logged.
# ---------------------------------------------------------------------------


def _notify_step(request: LeaveRequest, step) -> None:
    """Tell whoever may decide the step; when no one may (an `any` fallback with no eligible
    holder), tell HR that it needs `:reassign` or `:decide-as-admin`."""
    try:
        with transaction.atomic():
            deciders = steps.eligible_user_ids(step, request)
            if deciders:
                notifications.notify_leave_submitted(request=request, recipient_ids=deciders)
            else:
                excluded = {subject_of(request).user_id, request.submitted_by}
                notifications.notify_leave_unassigned(
                    request=request,
                    recipient_ids=[
                        user_id for user_id in hr_recipients(request) if user_id not in excluded
                    ],
                )
    except Exception:
        logger.exception("the step notice failed for staff leave request %s", request.pk)


def _notify_decided(request: LeaveRequest) -> None:
    try:
        with transaction.atomic():
            notifications.notify_leave_decided(
                request=request, recipient_ids=decision_recipients(request)
            )
    except Exception:
        logger.exception("hr.leave-decided failed for staff leave request %s", request.pk)


def _notify_step_decided(request: LeaveRequest, *, actor_id: uuid.UUID) -> None:
    """Tell the requester that an intermediate step was approved (§12); HR hears only the end."""
    requester = subject_of(request).user_id
    if requester is None:
        return
    levels = list(request.approvals.alive().values_list("level", "approver_id"))
    decided = max((level for level, approver in levels if approver == actor_id), default=0)
    decision = f"approved at step {decided} of {len(levels)}, and moves to the next step"
    try:
        with transaction.atomic():
            notifications.notify_leave_decided(
                request=request, recipient_ids=[requester], decision=decision
            )
    except Exception:
        logger.exception("hr.leave-decided failed for staff leave request %s", request.pk)


def decision_recipients(request: LeaveRequest) -> list[uuid.UUID]:
    """The requester, and HR (`hr_recipients`)."""
    staff = subject_of(request)
    recipients = [staff.user_id] if staff.user_id is not None else []
    recipients += [user_id for user_id in hr_recipients(request) if user_id not in recipients]
    return recipients


def hr_recipients(request: LeaveRequest) -> list[uuid.UUID]:
    """Holders of `hr.leave-request.manage` whose scope reaches the staff member's campus (a
    campus-scoped HR user is not told of other campuses' staff)."""
    campus_id = subject_of(request).campus_id
    return [
        user.pk
        for user in holders_of_permission(MANAGE_KEY, tenant_id=request.tenant_id).order_by("pk")
        if scope_reaches_campus(scopes_for(user, MANAGE_KEY), campus_id)
    ]
