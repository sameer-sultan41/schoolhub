"""Business rules for `library_members`: identity, limits and status."""

from __future__ import annotations

from datetime import date
from uuid import UUID

from django.db import transaction
from django.db.models import QuerySet
from rest_framework.exceptions import ValidationError

from apps.library.duplicates import duplicates_as_field_errors
from apps.library.models import (
    OPEN_LOAN_STATUSES,
    LibraryMember,
    MemberStatus,
    MemberType,
)
from apps.library.numbering import next_member_no
from apps.library.settings.services import library_settings
from apps.staff_management.services import assert_staff_active, lock_staff_by_user
from apps.student_management.services import assert_student_active, lock_student
from core.api.exceptions import Conflict, DomainRuleViolation
from core.audit.services import record_system_audit
from core.tenancy.context import require_current_tenant_id
from core.tenancy.models import Tenant

OPEN_LOANS_REFUSED = "This member still has books on loan. Return them first."
STATUS_CHANGED = "This member's status changed while you were editing. Reload and try again."


def limit_setting_names(member_type: str) -> dict[str, str]:
    """Each member limit and the library setting that supplies its default and bounds."""
    return {
        "max_books": f"{member_type}_max_books",
        "max_loan_days": f"{member_type}_loan_days",
    }


def identity_errors(member_type: str, student: object, user_id: UUID | None) -> dict[str, str]:
    """A student member is a student record and no account; a staff member the reverse."""
    errors = {}
    if member_type == MemberType.STUDENT:
        if student is None:
            errors["student_id"] = "A student member needs a student."
        if user_id is not None:
            errors["user_id"] = "A student member takes no user account."
    else:
        if user_id is None:
            errors["user_id"] = "A staff member needs a user account."
        if student is not None:
            errors["student_id"] = "A staff member takes no student."
    return errors


def _lock_active_person(*, student_id: UUID | None, user_id: UUID | None) -> None:
    """Lock the student or staff row, so membership cannot open while that person leaves."""
    if student_id is not None:
        student = lock_student(student_id)
        if student is None:
            raise ValidationError({"student_id": ["This student does not exist."]})
        assert_student_active(student)
    else:
        staff = lock_staff_by_user(user_id) if user_id is not None else None
        if staff is None:
            raise ValidationError({"user_id": ["No staff member has this account."]})
        assert_staff_active(staff)


@transaction.atomic
def create_member(
    *,
    member_type: str,
    student=None,
    user_id: UUID | None = None,
    max_books: int | None = None,
    max_loan_days: int | None = None,
    actor_id: UUID,
) -> LibraryMember:
    """Open a membership. A limit left out is copied from the school's policy and kept."""
    errors = identity_errors(member_type, student, user_id)
    if errors:
        raise DomainRuleViolation(errors)
    _lock_active_person(student_id=None if student is None else student.pk, user_id=user_id)

    config = library_settings()
    limits = {"max_books": max_books, "max_loan_days": max_loan_days}
    for name, setting in limit_setting_names(member_type).items():
        if limits[name] is None:
            limits[name] = getattr(config, setting)
    tenant = Tenant.objects.get(pk=require_current_tenant_id())
    with duplicates_as_field_errors():
        return LibraryMember.objects.create(
            tenant=tenant,
            member_type=member_type,
            student=student,
            user_id=user_id,
            member_no=next_member_no(tenant_id=tenant.pk),
            joined_on=tenant.local_date(),
            created_by=actor_id,
            updated_by=actor_id,
            **limits,
        )


@transaction.atomic
def update_member(
    member: LibraryMember, /, *, status: str | None = None, **fields
) -> LibraryMember:
    """Change limits or status. Reactivating rechecks the person; closing needs every book back."""
    # The person before the member: the lock order every circulation write follows.
    if status == MemberStatus.ACTIVE and member.status != MemberStatus.ACTIVE:
        _lock_active_person(student_id=member.student_id, user_id=member.user_id)
    current = (
        LibraryMember.objects.select_for_update().values_list("status", flat=True).get(pk=member.pk)
    )
    if status is None:
        member.status = current
    else:
        # Every decision below rests on the status the caller read.
        if current != member.status:
            raise Conflict(STATUS_CHANGED)
        closing = status == MemberStatus.CLOSED and current != MemberStatus.CLOSED
        if closing and member.issues.alive().filter(status__in=OPEN_LOAN_STATUSES).exists():
            raise DomainRuleViolation({"status": OPEN_LOANS_REFUSED})
        if status != current:
            fields["status"] = status
    for name, value in fields.items():
        setattr(member, name, value)
    member.save(update_fields=[*fields, "updated_at"])
    return member


@transaction.atomic
def suspend_member_for_student(
    *, student_id: UUID, actor_id: UUID, left_on: date | None = None
) -> None:
    """Stop a departing student borrowing. No membership, or none active: nothing happens.

    ``left_on`` changes nothing: borrowing stops now, whatever leaving date was recorded.

    Locks the student before the member, the circulation lock order; safe to repeat in a
    transaction that already holds it.
    """
    # A student soft-deleted here is not found, and the membership is suspended all the same.
    lock_student(student_id)
    _suspend(LibraryMember.objects.alive().filter(student_id=student_id), actor_id=actor_id)


@transaction.atomic
def suspend_member_for_user(*, user_id: UUID, actor_id: UUID) -> None:
    """Stop a departing staff member borrowing, as `suspend_member_for_student` does a student.

    Locks the staff row before the member; an exited or soft-deleted one is no obstacle.
    """
    lock_staff_by_user(user_id)
    _suspend(
        LibraryMember.objects.alive().filter(user_id=user_id, member_type=MemberType.STAFF),
        actor_id=actor_id,
    )


def _suspend(memberships: QuerySet[LibraryMember], *, actor_id: UUID) -> None:
    """Suspend the active one of a person's `memberships`, if any. The caller locks the person."""
    member = memberships.select_for_update().filter(status=MemberStatus.ACTIVE).first()
    if member is None:
        return
    member.status = MemberStatus.SUSPENDED
    member.updated_by = actor_id
    member.save(update_fields=["status", "updated_by", "updated_at"])
    record_system_audit(
        member.tenant_id,
        "update",
        member,
        context={
            "status": MemberStatus.SUSPENDED,
            "student_id": member.student_id,
            "user_id": member.user_id,
        },
        actor_id=actor_id,
    )
