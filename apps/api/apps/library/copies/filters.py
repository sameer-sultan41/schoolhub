from __future__ import annotations

import django_filters

from apps.library.models import BookCopy


class BookCopyFilterSet(django_filters.FilterSet):
    # Explicit UUIDFilters: `Meta.fields` on a foreign key validates the id with no tenant bound.
    book_title_id = django_filters.UUIDFilter(field_name="book_title_id")
    campus_id = django_filters.UUIDFilter(field_name="campus_id")

    class Meta:
        model = BookCopy
        fields = {"status": ["exact"]}
