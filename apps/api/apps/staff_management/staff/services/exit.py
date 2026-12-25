"""`:exit` — clearance checks (module doc §7, §11) and the status transition."""

from __future__ import annotations

import uuid
from datetime import date

from django.db import transaction
from rest_framework.exceptions import NotFound

from apps.staff_management import exit_hooks
from apps.staff_management.models import EXITED_EMPLOYMENT_STATUSES, EmploymentStatus, Staff
from apps.staff_management.staff.services.access import end_staff_access
from apps.staff_management.visibility import sync_staff_photos
from core.api.exceptions import Conflict, DomainRuleViolation


def is_sole_class_teacher(*, staff: Staff) -> bool:
    """§11: exit is blocked while the staff member is the sole class teacher

    for any section — imported lazily to avoid a hard import-time dependency
    on school_organization beyond what the module doc already declares.
    """
    from apps.school_organization.models import Section

    return Section.objects.alive().filter(class_teacher_staff_id=staff.pk).exists()


def has_direct_reports(*, staff: Staff) -> bool:
    """§11: exit is blocked while other staff still report to this one."""
    return Staff.objects.alive().filter(reports_to_id=staff.pk).exists()


def is_referenced_as_head(*, staff: Staff) -> bool:
    """§11: exit is blocked while this staff heads a campus or department."""
    from apps.school_organization.models import Campus, Department

    return (
        Campus.objects.alive().filter(head_staff_id=staff.pk).exists()
        or Department.objects.alive().filter(head_staff_id=staff.pk).exists()
    )


def is_referenced_as_house_master(*, staff: Staff) -> bool:
    """§11: exit is blocked while this staff is set as a house master."""
    from apps.school_organization.models import House

    return House.objects.alive().filter(house_master_staff_id=staff.pk).exists()


def clearance_blockers(staff: Staff) -> list[str]:
    """What must be settled before this exit (§7 exit workflow), in full sentences.

    Ends with what other modules registered in `exit_hooks`: the library's unreturned books.
    Assets, advances and teaching allocations have no check yet.
    """
    blockers = []
    if is_sole_class_teacher(staff=staff):
        blockers.append(
            "This staff member is the class teacher for one or more sections. "
            "Reassign those sections before exiting them."
        )
    if has_direct_reports(staff=staff):
        blockers.append(
            "One or more staff members report to this staff member. Reassign their "
            "reporting line before exiting them."
        )
    if is_referenced_as_head(staff=staff):
        blockers.append(
            "This staff member is set as the head of a campus or department. "
            "Reassign that headship before exiting them."
        )
    if is_referenced_as_house_master(staff=staff):
        blockers.append(
            "This staff member is set as a house master. Reassign that house before exiting them."
        )
    return [*blockers, *exit_hooks.registered_blockers(staff)]


def _lock_loaded_staff(staff: Staff) -> None:
    """Lock `staff`'s row and reload it, so later checks read the current row; 404 if deleted."""
    try:
        staff.refresh_from_db(from_queryset=Staff.objects.alive().select_for_update())
    except Staff.DoesNotExist as missing:
        raise NotFound("This staff record no longer exists.") from missing


def lock_staff_for_delete(staff: Staff) -> None:
    """Lock the staff row and refuse with a 409 while another module still has a claim on them."""
    _lock_loaded_staff(staff)
    blockers = exit_hooks.registered_blockers(staff)
    if blockers:
        raise Conflict(f"Cannot delete this staff member. {' '.join(blockers)}")


@transaction.atomic
def exit_staff(
    *,
    staff: Staff,
    exit_date: date,
    exit_reason: str,
    actor_id: uuid.UUID,
    exit_type: str = EmploymentStatus.RESIGNED,
) -> Staff:
    _lock_loaded_staff(staff)
    if staff.employment_status in EXITED_EMPLOYMENT_STATUSES:
        raise Conflict(f"This staff member has already exited ({staff.employment_status}).")
    if exit_date < staff.joining_date:
        raise DomainRuleViolation({"exit_date": "exit_date must be on or after joining_date."})
    blockers = clearance_blockers(staff)
    if blockers:
        raise DomainRuleViolation({"non_field": " ".join(blockers)})

    staff.employment_status = exit_type
    staff.exit_date = exit_date
    staff.exit_reason = exit_reason
    staff.updated_by = actor_id
    staff.save(
        update_fields=["employment_status", "exit_date", "exit_reason", "updated_by", "updated_at"]
    )
    # Before `end_staff_access`, which can unlink the account the handlers know the person by.
    exit_hooks.run_exit_handlers(user_id=staff.user_id, actor_id=actor_id)
    end_staff_access(staff, actor_id=actor_id, reason="exit")
    sync_staff_photos({staff.photo_file_id})
    return staff
