"""Record scope outside a viewset: campus reach for writes, and the copies a job may read."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from django.db.models import QuerySet

from core.rbac.models import RecordScope
from core.rbac.permissions import AnyOf, RbacUser, ScopeKwargs, scope_queryset, scopes_for

#: `BookCopyViewSet`'s record-scope settings, for reads that have no viewset.
COPY_SCOPE: ScopeKwargs = {
    "own_field": None,
    "campus_field": "campus_id",
    "campus_allows_null": True,
}

#: `BookTitleViewSet`'s: one catalogue for the whole school.
TITLE_SCOPE: ScopeKwargs = {
    "own_field": None,
    "campus_field": None,
    "campus_allows_null": False,
}

#: `BookIssueViewSet`'s.
LOAN_SCOPE: ScopeKwargs = {
    "own_field": "library_member__user_id",
    "campus_field": "book_copy__campus_id",
    "campus_allows_null": True,
}

#: `LibraryFineViewSet`'s.
FINE_SCOPE: ScopeKwargs = {
    "own_field": "library_member__user_id",
    "campus_field": "book_issue__book_copy__campus_id",
    "campus_allows_null": True,
}

#: `StockAuditViewSet`'s.
STOCK_AUDIT_SCOPE: ScopeKwargs = {
    "own_field": None,
    "campus_field": "campus_id",
    "campus_allows_null": True,
}


def readable_under(
    queryset: QuerySet[Any], user: RbacUser, *keys: str | AnyOf, scope: ScopeKwargs
) -> QuerySet[Any]:
    """The rows every one of `keys` lets `user` reach, as a viewset narrows an action's rows."""
    for key in keys:
        queryset = scope_queryset(queryset, user, permission=key, **scope)
    return queryset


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


def reaches_whole_school(user: RbacUser, *keys: str | AnyOf) -> bool:
    """Whether `user` holds every one of `keys` for all campuses."""
    whole = True
    for key in keys:
        whole = whole and RecordScope.ALL in scopes_for(user, key)
    return whole
