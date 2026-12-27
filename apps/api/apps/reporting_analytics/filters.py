"""Filters shared by the saved reports and the schedules."""

from __future__ import annotations

from typing import Any

import django_filters
from django.db.models import QuerySet


class OwnedFilterSet(django_filters.FilterSet):
    mine = django_filters.BooleanFilter(
        method="filter_mine", help_text="true: only your own. false: only other people's."
    )

    def filter_mine(self, queryset: QuerySet[Any], name: str, value: bool) -> QuerySet[Any]:
        own = {"created_by": self.request.user.pk}
        return queryset.filter(**own) if value else queryset.exclude(**own)
