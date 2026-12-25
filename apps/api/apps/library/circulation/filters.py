from __future__ import annotations

import django_filters
from django.db.models import QuerySet

from apps.library.circulation.services import loan_status_filter, school_today
from apps.library.models import BookIssue, LoanStatus


class BookIssueFilterSet(django_filters.FilterSet):
    # Explicit UUIDFilters: `Meta.fields` on a foreign key validates the id with no tenant bound.
    member_id = django_filters.UUIDFilter(field_name="library_member_id")
    student_id = django_filters.UUIDFilter(field_name="library_member__student_id")
    book_copy_id = django_filters.UUIDFilter(field_name="book_copy_id")
    book_title_id = django_filters.UUIDFilter(field_name="book_copy__book_title_id")
    status = django_filters.ChoiceFilter(
        choices=LoanStatus.choices,
        method="filter_status",
        help_text="An open loan past its due date is `overdue`, never `issued`.",
    )
    due_before = django_filters.DateFilter(field_name="due_on", lookup_expr="lt")

    class Meta:
        model = BookIssue
        fields: list[str] = []

    def filter_status(
        self, queryset: QuerySet[BookIssue], name: str, value: str
    ) -> QuerySet[BookIssue]:
        return queryset.filter(loan_status_filter(value, school_today()))
