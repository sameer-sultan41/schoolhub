from __future__ import annotations

import django_filters
from django.db.models import QuerySet

from apps.library.copies.services import find_copy
from apps.library.models import BookCopy


class BookCopyFilterSet(django_filters.FilterSet):
    # Explicit UUIDFilters: `Meta.fields` on a foreign key validates the id with no tenant bound.
    book_title_id = django_filters.UUIDFilter(field_name="book_title_id")
    campus_id = django_filters.UUIDFilter(field_name="campus_id")
    code = django_filters.CharFilter(
        method="filter_code",
        help_text="A scanned code: an exact barcode, or else an exact accession number.",
    )

    class Meta:
        model = BookCopy
        fields = {"status": ["exact"]}

    def filter_code(
        self, queryset: QuerySet[BookCopy], name: str, value: str
    ) -> QuerySet[BookCopy]:
        copy = find_copy(value)
        return queryset.none() if copy is None else queryset.filter(pk=copy.pk)
