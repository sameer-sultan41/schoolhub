"""What an approval rule needs to know about one user (ADR-0047).

Facts only: whether the user may decide a given step is the owning module's rule.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field

from core.rbac.models import RecordScope, User, UserRole
from core.rbac.permissions import scopes_for


@dataclass(frozen=True)
class Approver:
    """What an approval rule reads about one user, loaded once (two queries, the first cached)."""

    user_id: uuid.UUID
    approve_scopes: dict[str, list[uuid.UUID | None]] = field(default_factory=dict)
    role_ids: frozenset[uuid.UUID] = frozenset()

    def reaches_campus(self, campus_id: uuid.UUID | None) -> bool:
        return scope_reaches_campus(self.approve_scopes, campus_id)


def scope_reaches_campus(
    scopes: dict[str, list[uuid.UUID | None]], campus_id: uuid.UUID | None
) -> bool:
    """Whether one key's scopes (`scopes_for`) reach a campus: `all`, or `campus` naming it."""
    if RecordScope.ALL in scopes:
        return True
    return campus_id is not None and campus_id in scopes.get(RecordScope.CAMPUS, ())


def approver_for(user_id: uuid.UUID, *, permission: str) -> Approver:
    """``permission``'s scopes and the live roles of an active user; nothing for any other."""
    user = User.objects.filter(pk=user_id, is_active=True, deleted_at__isnull=True).first()
    if user is None:
        return Approver(user_id)
    role_ids = UserRole.objects.filter(
        user_id=user_id, deleted_at__isnull=True, role__deleted_at__isnull=True
    ).values_list("role_id", flat=True)
    return Approver(user_id, scopes_for(user, permission), frozenset(role_ids))
