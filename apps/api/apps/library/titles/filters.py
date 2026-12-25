from __future__ import annotations

import django_filters
from django.db.models import QuerySet

from apps.library.models import BookTitle
from apps.library.titles.services import search_titles


class BookTitleFilterSet(django_filters.FilterSet):
    # The longest searchable column bounds the term.
    search = django_filters.CharFilter(
        method="filter_search",
        max_length=BookTitle._meta.get_field("title").max_length,
        help_text="Word prefixes of title, subtitle and authors, or an exact ISBN, barcode or "
        "accession number.",
    )
    # An explicit UUIDFilter: `Meta.fields` on a foreign key validates the id with no tenant bound.
    category_id = django_filters.UUIDFilter(field_name="book_category_id")
    language = django_filters.CharFilter(field_name="language", lookup_expr="iexact")
    available = django_filters.BooleanFilter(method="filter_available")

    class Meta:
        model = BookTitle
        fields: list[str] = []

    def filter_search(
        self, queryset: QuerySet[BookTitle], name: str, value: str
    ) -> QuerySet[BookTitle]:
        return search_titles(queryset, value)

    def filter_available(
        self, queryset: QuerySet[BookTitle], name: str, value: bool
    ) -> QuerySet[BookTitle]:
        if value:
            return queryset.filter(available_copies__gt=0)
        return queryset.filter(available_copies=0)
