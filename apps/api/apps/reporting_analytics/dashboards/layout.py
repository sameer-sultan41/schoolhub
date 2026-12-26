"""Which figures each role sees first on the home page.

Order only: `core.reports.access` decides which of them a person sees at all.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from core.rbac.models import UserRole

if TYPE_CHECKING:
    from core.rbac.models import User
    from core.reports.tiles import TileDefinition

_WHOLE_SCHOOL = (
    "attendance.today",
    "fees.collected-this-month",
    "fees.outstanding",
    "admissions.open-applications",
    "hr.on-leave-today",
    "certificates.pending",
    "library.overdue",
    "inventory.low-stock",
    "transport.maintenance-due",
)
_ACADEMIC = (
    "attendance.today",
    "hr.on-leave-today",
    "certificates.pending",
    "admissions.open-applications",
    "fees.outstanding",
    "fees.collected-this-month",
    "library.overdue",
)
_FINANCE = ("fees.collected-this-month", "fees.outstanding")

#: A person with several roles gets their lists in this order. A role that is not here, such as
#: one the school made, still gets every tile it may see.
ROLE_TILES: dict[str, tuple[str, ...]] = {
    "school_owner": _WHOLE_SCHOOL,
    "school_admin": _WHOLE_SCHOOL,
    "principal": _ACADEMIC,
    "vice_principal": _ACADEMIC,
    "accountant": _FINANCE,
    "finance_staff": _FINANCE,
    "hr_staff": ("hr.on-leave-today", "certificates.pending"),
    "admission_staff": ("admissions.open-applications",),
    "reception": ("admissions.open-applications", "attendance.today"),
    "librarian": ("library.overdue",),
    "transport_manager": ("transport.maintenance-due",),
    "store_keeper": ("inventory.low-stock",),
    "it_admin": ("inventory.low-stock",),
    "class_teacher": ("attendance.today", "library.overdue"),
    "teacher": ("attendance.today", "library.overdue"),
}


def in_role_order(tiles: list[TileDefinition], user: User) -> list[TileDefinition]:
    """``tiles``, each once: those the user's roles name first, then the rest as they came."""
    held = set(
        UserRole.objects.filter(
            user=user, deleted_at__isnull=True, role__deleted_at__isnull=True
        ).values_list("role__slug", flat=True)
    )
    first = dict.fromkeys(key for role, keys in ROLE_TILES.items() if role in held for key in keys)
    position = {key: index for index, key in enumerate(first)}
    return sorted(tiles, key=lambda tile: position.get(tile.key, len(position)))
