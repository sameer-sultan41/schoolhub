"""Business rules for `book_issues`: issue, return, renew and lost.

Every path locks in one order: person, member, stock audit, copy, loan, fine, title. A catalogue
import locks the school's `tenants` row before its category, title and copies. This module alone
sets or clears a copy's `issued` status.
"""

from __future__ import annotations

import datetime
from functools import partial
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import Q
from rest_framework.exceptions import NotFound

from apps.library import notifications
from apps.library.duplicates import violated_constraint
from apps.library.fines.services import (
    draft_damage_fine,
    draft_lost_fine,
    fine_blocker,
    sync_overdue_fine,
)
from apps.library.models import (
    LOAN_OPEN_COPY_UNIQUE,
    OPEN_LOAN_STATUSES,
    BookCopy,
    BookIssue,
    CopyStatus,
    LibraryMember,
    LoanStatus,
    MemberStatus,
    ReturnCondition,
)
from apps.library.settings.services import library_settings
from apps.library.titles.services import recount_title
from apps.staff_management.services import assert_staff_active, lock_staff_by_user
from apps.student_management.services import assert_student_active, lock_student
from core.api.exceptions import Conflict, DomainRuleViolation
from core.audit.services import record_system_audit
from core.tenancy.context import require_current_tenant_id
from core.tenancy.dates import local_date_for

COPY_ON_LOAN = "This copy is already on loan. Reload and try again."


def school_today() -> datetime.date:
    """Today in the school's own time zone."""
    return local_date_for(require_current_tenant_id())


def loan_status_on(loan: BookIssue, today: datetime.date) -> str:
    """An open loan is overdue from the day after its due date, whatever status is stored."""
    if loan.status not in OPEN_LOAN_STATUSES:
        return loan.status
    return LoanStatus.OVERDUE if loan.due_on < today else LoanStatus.ISSUED


def loan_status_filter(status: str, today: datetime.date) -> Q:
    """The rows `loan_status_on` gives `status`. Change the two together."""
    if status == LoanStatus.OVERDUE:
        return Q(status__in=OPEN_LOAN_STATUSES, due_on__lt=today)
    if status == LoanStatus.ISSUED:
        return Q(status__in=OPEN_LOAN_STATUSES, due_on__gte=today)
    return Q(status=status)


def issue_blockers(member: LibraryMember) -> list[str]:
    """Why this member may not borrow now; empty when they may. The caller holds their lock."""
    blockers = []
    if member.status != MemberStatus.ACTIVE:
        blockers.append(f"This membership is {member.status}.")
    on_loan = BookIssue.objects.filter(library_member=member, status__in=OPEN_LOAN_STATUSES).count()
    if on_loan >= member.max_books:
        blockers.append(f"This member already has {on_loan} of {member.max_books} books on loan.")
    unpaid = fine_blocker(member)
    if unpaid is not None:
        blockers.append(unpaid)
    return blockers


def _lock_active_person(member: LibraryMember) -> None:
    """Lock the student or staff row, so a loan cannot start while that person leaves."""
    if member.student_id is not None:
        student = lock_student(member.student_id)
        if student is None:
            raise DomainRuleViolation({"member_id": "This student's record no longer exists."})
        assert_student_active(student)
        return
    staff = lock_staff_by_user(member.user_id) if member.user_id is not None else None
    if staff is None:
        raise DomainRuleViolation({"member_id": "This person's staff record no longer exists."})
    assert_staff_active(staff)


def _move_copy(copy: BookCopy, *, status: str, actor_id: UUID, condition: str = "") -> None:
    """Set a locked copy's status, and its condition when one is given, then recount its title."""
    copy.status = status
    copy.condition = condition or copy.condition
    copy.updated_by = actor_id
    copy.save(update_fields=["status", "condition", "updated_by", "updated_at"])
    recount_title(title_id=copy.book_title_id)


@transaction.atomic
def issue_copy(
    *,
    copy_id: UUID,
    member_id: UUID,
    due_on: datetime.date | None,
    override_reason: str,
    actor_id: UUID,
) -> BookIssue:
    """Lend an available copy. A due date other than the member's own period needs a reason."""
    _lock_active_person(LibraryMember.objects.get(pk=member_id))
    member = LibraryMember.objects.select_for_update().get(pk=member_id)
    copy = BookCopy.objects.alive().select_for_update().filter(pk=copy_id).first()
    if copy is None:
        raise NotFound()

    blockers = issue_blockers(member)
    if blockers:
        raise DomainRuleViolation({"member_id": blockers})
    if copy.status != CopyStatus.AVAILABLE:
        raise DomainRuleViolation({"non_field": f"This copy is {copy.status}, not available."})

    today = school_today()
    default_due_on = today + datetime.timedelta(days=member.max_loan_days)
    due_on = due_on or default_due_on
    reason = override_reason.strip()
    if due_on < today:
        raise DomainRuleViolation({"due_on": "The due date cannot be in the past."})
    if due_on != default_due_on and not reason:
        raise DomainRuleViolation(
            {"override_reason": "Give a reason for a due date other than the usual one."}
        )

    try:
        with transaction.atomic():
            loan = BookIssue.objects.create(
                tenant_id=member.tenant_id,
                book_copy=copy,
                library_member=member,
                issued_on=today,
                due_on=due_on,
                created_by=actor_id,
                updated_by=actor_id,
            )
    except IntegrityError as error:
        if violated_constraint(error) != LOAN_OPEN_COPY_UNIQUE:
            raise
        raise Conflict(COPY_ON_LOAN) from error
    _move_copy(copy, status=CopyStatus.ISSUED, actor_id=actor_id)

    if due_on != default_due_on:
        record_system_audit(
            loan.tenant_id,
            "due_date_overridden",
            loan,
            context={
                "due_on": due_on.isoformat(),
                "default_due_on": default_due_on.isoformat(),
                "reason": reason,
            },
            actor_id=actor_id,
        )
    # Robust: a notice that fails is logged, and the saved loan is still reported as saved.
    transaction.on_commit(
        partial(notifications.notify_book_issued, tenant_id=loan.tenant_id, issue_id=loan.pk),
        robust=True,
    )
    return loan


def _lock_open_loan(issue_id: UUID) -> BookIssue:
    """The loan with its member, copy and own row locked in that order; 409 once it has ended.

    The person is not checked: someone who has left still returns their books.
    """
    seen = BookIssue.objects.get(pk=issue_id)
    member = LibraryMember.objects.select_for_update().get(pk=seen.library_member_id)
    copy = BookCopy.objects.select_for_update().get(pk=seen.book_copy_id)
    loan = BookIssue.objects.select_for_update().get(pk=issue_id)
    if loan.status not in OPEN_LOAN_STATUSES:
        raise Conflict(f"This loan is already {loan.status}. Reload to see it.")
    loan.library_member = member
    loan.book_copy = copy
    return loan


@transaction.atomic
def return_copy(*, issue_id: UUID, condition: str, actor_id: UUID) -> BookIssue:
    """End a loan. A damaged copy leaves circulation; any other is available again."""
    loan = _lock_open_loan(issue_id)
    today = school_today()
    loan.status = LoanStatus.RETURNED
    loan.returned_on = today
    loan.condition_on_return = condition
    loan.updated_by = actor_id
    loan.save(
        update_fields=["status", "returned_on", "condition_on_return", "updated_by", "updated_at"]
    )
    sync_overdue_fine(issue=loan, as_of=today)
    damaged = condition == ReturnCondition.DAMAGED
    if damaged:
        draft_damage_fine(issue=loan, actor_id=actor_id)
    _move_copy(
        loan.book_copy,
        status=CopyStatus.DAMAGED if damaged else CopyStatus.AVAILABLE,
        condition=condition,
        actor_id=actor_id,
    )
    return loan


@transaction.atomic
def renew_issue(*, issue_id: UUID, actor_id: UUID) -> BookIssue:
    """Lend for another full period from today, within the school's renewal limit."""
    loan = _lock_open_loan(issue_id)
    today = school_today()
    if loan_status_on(loan, today) == LoanStatus.OVERDUE:
        raise DomainRuleViolation(
            {"non_field": "An overdue loan cannot be renewed. Return the book first."}
        )
    limit = library_settings().max_renewals
    if loan.renewals_count >= limit:
        raise DomainRuleViolation({"non_field": f"This loan has used all {limit} of its renewals."})
    due_on = today + datetime.timedelta(days=loan.library_member.max_loan_days)
    if due_on <= loan.due_on:
        raise DomainRuleViolation(
            {"non_field": f"Renewing today would not extend this loan. It is due on {loan.due_on}."}
        )
    loan.due_on = due_on
    # The nightly job announces the move from issued to overdue, so a new period starts issued.
    loan.status = LoanStatus.ISSUED
    loan.renewals_count += 1
    loan.updated_by = actor_id
    loan.save(update_fields=["due_on", "status", "renewals_count", "updated_by", "updated_at"])
    return loan


@transaction.atomic
def mark_lost(*, issue_id: UUID, actor_id: UUID) -> BookIssue:
    """End a loan whose book is gone. The loan stays lost even if the copy is found later."""
    loan = _lock_open_loan(issue_id)
    loan.status = LoanStatus.LOST
    loan.updated_by = actor_id
    loan.save(update_fields=["status", "updated_by", "updated_at"])
    sync_overdue_fine(issue=loan, as_of=school_today())
    draft_lost_fine(issue=loan, actor_id=actor_id)
    _move_copy(loan.book_copy, status=CopyStatus.LOST, actor_id=actor_id)
    return loan
