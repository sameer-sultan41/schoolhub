"""The `mine` filter shared by hr_leave's per-staff lists."""

from __future__ import annotations

from django.db.models import QuerySet


def filter_own_staff_rows(queryset: QuerySet, user, value: bool) -> QuerySet:
    """Narrow a visible set of rows that carry a `staff` to the caller's own, or to the rest.

    It only narrows what `get_queryset` already returned, so it never shows a row the caller
    could not read without it.
    """
    if user is None or not user.is_authenticated:
        return queryset.none()
    own = {"staff__user_id": user.pk}
    return queryset.filter(**own) if value else queryset.exclude(**own)
