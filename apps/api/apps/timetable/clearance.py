"""What the timetable reports when a staff member leaves: published lessons in their name.

`TimetableConfig.ready()` registers it.
"""

from __future__ import annotations

from django.db.models import Count

from apps.school_organization.services import LOCKED_SESSION_STATES
from apps.staff_management.models import Staff
from apps.timetable.models import SlotStatus, TimetableSlot
from apps.timetable.views import FEATURE
from core.tenancy.features import is_feature_enabled

#: Sections named in the blocker; the rest are only counted.
MAX_SECTIONS_NAMED = 5


def staff_clearance(staff: Staff) -> list[str]:
    """Drafts are left out: a publish refuses a teacher who has left (`teacher_has_left`)."""
    if not is_feature_enabled(FEATURE, tenant_id=staff.tenant_id):
        return []
    sections = list(
        TimetableSlot.objects.alive()
        .filter(staff_id=staff.pk, status=SlotStatus.PUBLISHED, effective_to__isnull=True)
        .exclude(academic_session__status__in=LOCKED_SESSION_STATES)
        .values("section__school_class__name", "section__name")
        .annotate(lessons=Count("pk"))
        .order_by("section__school_class__level", "section__name")
    )
    if not sections:
        return []
    lessons = sum(row["lessons"] for row in sections)
    named = ", ".join(
        f"{row['section__school_class__name']} {row['section__name']}"
        for row in sections[:MAX_SECTIONS_NAMED]
    )
    hidden = len(sections) - MAX_SECTIONS_NAMED
    more = f" and {hidden} more" if hidden > 0 else ""
    verb = "weekly lesson is" if lessons == 1 else "weekly lessons are"
    return [
        f"{lessons} {verb} still in their name on the published timetable, for {named}{more}. "
        "Publish each with another teacher, or with none, first."
    ]
