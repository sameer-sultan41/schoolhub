from __future__ import annotations

import django_filters

from apps.library.models import BookCategory


class BookCategoryFilterSet(django_filters.FilterSet):
    # An explicit UUIDFilter: `Meta.fields` on a foreign key validates the id with no tenant bound.
    parent_id = django_filters.UUIDFilter(field_name="parent_id")

    class Meta:
        model = BookCategory
        fields: list[str] = []
