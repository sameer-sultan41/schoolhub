"""Campus reach for writes, which have no row yet for the list scoping to filter."""

from __future__ import annotations

from uuid import UUID

from core.rbac.models import RecordScope
from core.rbac.permissions import AnyOf, RbacUser, scopes_for


def may_reach_campus(user: RbacUser, permission: str | AnyOf, campus_id: UUID | None) -> bool:
    """Whether `permission` lets `user` write a row of this campus, or a shared one (None).

    The reach the lists give the same key: a campus-scoped holder has their own campuses and
    the shared rows.
    """
    scopes = scopes_for(user, permission)
    if RecordScope.ALL in scopes:
        return True
    campuses = {ref for ref in scopes.get(RecordScope.CAMPUS, []) if ref is not None}
    return bool(campuses) and (campus_id is None or campus_id in campuses)
