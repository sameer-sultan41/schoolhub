from __future__ import annotations

import django_filters

from apps.library.models import LibraryFine, LibraryFineType, ShownFineStatus


class LibraryFineFilterSet(django_filters.FilterSet):
    # Explicit UUIDFilters: `Meta.fields` on a foreign key validates the id with no tenant bound.
    member_id = django_filters.UUIDFilter(field_name="library_member_id")
    student_id = django_filters.UUIDFilter(field_name="library_member__student_id")
    book_issue_id = django_filters.UUIDFilter(field_name="book_issue_id")
    fine_type = django_filters.ChoiceFilter(choices=LibraryFineType.choices)
    status = django_filters.ChoiceFilter(
        field_name="shown_status",
        choices=ShownFineStatus.choices,
        help_text="The status shown: a posted fine is `paid` or `waived` once finance says so.",
    )

    class Meta:
        model = LibraryFine
        fields: list[str] = []
