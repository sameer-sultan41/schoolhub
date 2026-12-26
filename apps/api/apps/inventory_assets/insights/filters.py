"""The filter both insights take."""

from __future__ import annotations

import django_filters


class InsightFilterSet(django_filters.FilterSet):
    campus_id = django_filters.UUIDFilter(field_name="campus_id")
