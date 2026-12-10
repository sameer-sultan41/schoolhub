"""Policy rules: which policy covers a staff member, and when two policies collide.

`applicability` is `{campus_ids, department_ids, designation_ids, staff_types}`; a key that
is null or missing means "all" for that dimension.
"""

from __future__ import annotations

import datetime
from typing import TYPE_CHECKING

from django.db.models import Q

from apps.attendance.models import LeavePolicy, LeaveType
from core.api.exceptions import DomainRuleViolation

if TYPE_CHECKING:
    from apps.staff_management.models import Staff

# applicability key -> the Staff attribute it narrows on.
DIMENSIONS: dict[str, str] = {
    "campus_ids": "campus_id",
    "department_ids": "department_id",
    "designation_ids": "designation_id",
    "staff_types": "staff_type",
}


def specified_dimensions(applicability: object) -> dict[str, set[str]]:
    """The dimensions a policy narrows, as sets of strings; the rest mean "all"."""
    if not isinstance(applicability, dict):
        return {}
    return {
        key: {str(value) for value in applicability[key]}
        for key in DIMENSIONS
        if isinstance(applicability.get(key), list)
    }


def applicability_overlaps(first: object, second: object) -> bool:
    """True unless some dimension is specified in both with disjoint sets.

    A dimension specified in only one policy cannot separate them: a person outside it is
    still inside the other, so the two can cover the same staff member.
    """
    one, two = specified_dimensions(first), specified_dimensions(second)
    return not any(one[key].isdisjoint(two[key]) for key in one.keys() & two.keys())


def covers(policy: LeavePolicy, staff: Staff) -> bool:
    """Whether ``policy``'s applicability includes ``staff`` (dates are not checked)."""
    for key, attribute in DIMENSIONS.items():
        allowed = specified_dimensions(policy.applicability).get(key)
        if allowed is not None and str(getattr(staff, attribute)) not in allowed:
            return False
    return True


def assert_no_policy_overlap(policy: LeavePolicy) -> None:
    """Refuse an active policy that collides with another active policy of its type (422).

    Two policies collide when their effective ranges overlap (an open end is unbounded) and
    no dimension separates them. The leave type row is locked first, so two concurrent saves
    for one type cannot both pass the check. An inactive policy never collides.
    """
    if not policy.is_active:
        return
    LeaveType.objects.select_for_update(no_key=True).filter(pk=policy.leave_type_id).first()
    others = (
        LeavePolicy.objects.alive()
        .filter(leave_type_id=policy.leave_type_id, is_active=True)
        .exclude(pk=policy.pk)
    )
    if policy.effective_to is not None:
        others = others.filter(effective_from__lte=policy.effective_to)
    for other in others.filter(_open_or_ending_on_or_after(policy.effective_from)):
        if applicability_overlaps(policy.applicability, other.applicability):
            raise DomainRuleViolation(
                {
                    "effective_from": (
                        f"This policy overlaps '{other.name}' for the same leave type. "
                        "Change the dates, or narrow both to different departments, "
                        "designations, campuses or staff types."
                    )
                }
            )


def _open_or_ending_on_or_after(day: datetime.date) -> Q:
    return Q(effective_to__isnull=True) | Q(effective_to__gte=day)


def save_policy(policy: LeavePolicy) -> LeavePolicy:
    """Save ``policy`` after the overlap check, both under the leave type's row lock."""
    assert_no_policy_overlap(policy)
    policy.save()
    return policy


def resolve_policy(*, staff: Staff, leave_type: LeaveType, on: datetime.date) -> LeavePolicy:
    """The active policy of ``leave_type`` that covers ``staff`` on ``on``.

    The overlap rule means at most one policy covers a person on a day; if data predating it
    holds two, the one with the latest start wins. Raises a 422 naming the type when none.
    """
    candidates = (
        LeavePolicy.objects.alive()
        .filter(leave_type=leave_type, is_active=True, effective_from__lte=on)
        .filter(_open_or_ending_on_or_after(on))
        .order_by("-effective_from", "-created_at")
    )
    for policy in candidates:
        if covers(policy, staff):
            return policy
    raise DomainRuleViolation(
        {"leave_type_id": f"No leave policy covers you for '{leave_type.name}'."}
    )
