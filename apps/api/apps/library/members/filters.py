from __future__ import annotations

import django_filters

from apps.library.models import LibraryMember


class LibraryMemberFilterSet(django_filters.FilterSet):
    class Meta:
        model = LibraryMember
        fields = {"member_type": ["exact"], "status": ["exact"]}
