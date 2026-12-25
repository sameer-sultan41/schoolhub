from __future__ import annotations

import django_filters
from django.db.models import QuerySet

from apps.library.models import LibraryMember
from apps.library.serializers import collapse_whitespace


class LibraryMemberFilterSet(django_filters.FilterSet):
    member_no = django_filters.CharFilter(
        method="filter_member_no", help_text="The exact member number, in any case."
    )

    class Meta:
        model = LibraryMember
        fields = {"member_type": ["exact"], "status": ["exact"]}

    def filter_member_no(
        self, queryset: QuerySet[LibraryMember], name: str, value: str
    ) -> QuerySet[LibraryMember]:
        return queryset.filter(member_no__iexact=collapse_whitespace(value))
