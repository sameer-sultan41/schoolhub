"""Service rules exclusive to the Designation resource.

`assert_designation_active` (staff-creation validation) stays in the app-root
``services.py`` / moves into the ``staff/`` package — it is a Staff-side rule
despite the similar name, not a Designation one.
"""

from __future__ import annotations

from apps.staff_management.models import Designation, Staff
from core.api.exceptions import DomainRuleViolation


def assert_designation_deletable(*, designation: Designation) -> None:
    """Blocked while any staff record holds it, one who has left included (§6)."""
    if Staff.objects.alive().filter(designation=designation).exists():
        raise DomainRuleViolation(
            "This designation is on a staff record, so it cannot be removed. Deactivate it instead."
        )
