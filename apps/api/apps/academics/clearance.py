"""What academics reports when a staff member leaves: the subjects still allocated to them.

`AcademicsConfig.ready()` registers it.
"""

from __future__ import annotations

from apps.academics.models import TeacherSubjectAllocation
from apps.academics.views import FEATURE
from apps.school_organization.services import LOCKED_SESSION_STATES
from apps.staff_management.models import Staff
from core.tenancy.features import is_feature_enabled

#: Allocations named in the blocker; the rest are only counted.
MAX_ALLOCATIONS_NAMED = 5


def staff_clearance(staff: Staff) -> list[str]:
    """An allocation with an end date is a planned handover; one in a closed session is history."""
    if not is_feature_enabled(FEATURE, tenant_id=staff.tenant_id):
        return []
    held = list(
        TeacherSubjectAllocation.objects.alive()
        .filter(staff_id=staff.pk, effective_to__isnull=True)
        .exclude(academic_session__status__in=LOCKED_SESSION_STATES)
        .order_by("section__school_class__level", "section__name", "subject__name")
        .values_list("section__school_class__name", "section__name", "subject__name")
    )
    if not held:
        return []
    named = ", ".join(
        f"{subject} for {school_class} {section}"
        for school_class, section, subject in held[:MAX_ALLOCATIONS_NAMED]
    )
    hidden = len(held) - MAX_ALLOCATIONS_NAMED
    more = f" and {hidden} more" if hidden > 0 else ""
    noun = "teaching allocation" if len(held) == 1 else "teaching allocations"
    return [
        f"{len(held)} {noun} still open: {named}{more}. "
        "Each must be given to another teacher or ended first."
    ]
