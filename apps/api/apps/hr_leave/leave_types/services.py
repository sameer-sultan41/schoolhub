"""Rules of the leave-type catalogue that need more than the request body."""

from __future__ import annotations

from apps.attendance.models import LeaveAppliesTo, LeavePolicy, LeaveRequest, LeaveType
from core.api.exceptions import DomainRuleViolation

# The `applies_to` values of a type staff can take.
STAFF_APPLIES_TO = (LeaveAppliesTo.STAFF, LeaveAppliesTo.BOTH)


def assert_deletable(leave_type: LeaveType) -> None:
    """Refuse to delete a type that policies or requests still point at (422).

    The foreign keys are PROTECT, but a soft delete never trips them, so the rule is stated
    here: a type with a live policy, or with any request on record, is deactivated instead.
    """
    if LeavePolicy.objects.alive().filter(leave_type=leave_type).exists():
        raise DomainRuleViolation(
            "This leave type has leave policies. Delete them first, or deactivate the type."
        )
    if LeaveRequest.objects.alive().filter(leave_type=leave_type).exists():
        raise DomainRuleViolation(
            "This leave type has leave requests on record. Deactivate it instead of deleting it."
        )


def assert_applies_to_change_allowed(leave_type: LeaveType, new_applies_to: str) -> str | None:
    """A reason the type cannot switch to ``new_applies_to``, or None.

    A type cannot stop serving staff while a live policy covers it, nor stop serving
    students while a student request is on record: both would strand existing rows.
    """
    if new_applies_to == leave_type.applies_to:
        return None
    if (
        new_applies_to == LeaveAppliesTo.STUDENT
        and LeavePolicy.objects.alive().filter(leave_type=leave_type).exists()
    ):
        return "Staff leave policies use this type. Delete them before making it student-only."
    if (
        new_applies_to == LeaveAppliesTo.STAFF
        and LeaveRequest.objects.alive()
        .filter(leave_type=leave_type, student__isnull=False)
        .exists()
    ):
        return "Student leave requests use this type. Deactivate it rather than make it staff-only."
    return None
