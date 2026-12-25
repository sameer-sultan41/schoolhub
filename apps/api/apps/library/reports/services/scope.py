"""The rows one report may count: what the caller may read, narrowed by the filters."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from functools import cached_property
from typing import Any
from uuid import UUID

from django.db.models import Q, QuerySet

from apps.library.categories.services import subtree_ids
from apps.library.models import (
    BookCopy,
    BookIssue,
    BookTitle,
    LibraryFine,
    StockAudit,
    StockAuditStatus,
)
from apps.library.reports.filters import ReportFilters
from apps.library.scoping import (
    COPY_SCOPE,
    FINE_SCOPE,
    LOAN_SCOPE,
    STOCK_AUDIT_SCOPE,
    TITLE_SCOPE,
    readable_under,
)
from apps.student_management.services import STUDENT_SCOPE, active_students, with_active_class
from core.rbac.permissions import AnyOf, RbacUser


@dataclass(frozen=True)
class ReportResult:
    #: A queryset or a list, so the caller can read one page of it.
    rows: QuerySet[Any] | Sequence[dict[str, Any]]
    #: Computed over every row, whatever page is shown.
    totals: dict[str, Any]


@dataclass(frozen=True)
class ReportScope:
    """Every queryset holds only what each of `keys` lets `user` read."""

    filters: ReportFilters
    user: RbacUser
    keys: tuple[str | AnyOf, ...]

    @cached_property
    def _category_ids(self) -> set[UUID] | None:
        """The chosen category with its subcategories; None for every category."""
        category_id = self.filters.category_id
        return None if category_id is None else subtree_ids(category_id)

    def _narrowed(self, queryset: QuerySet[Any], *, campus: str, category: str) -> QuerySet[Any]:
        if self.filters.campus_id is not None:
            queryset = queryset.filter(**{campus: self.filters.campus_id})
        if self._category_ids is not None:
            queryset = queryset.filter(**{f"{category}__in": self._category_ids})
        return queryset

    def _of_borrowers(self, queryset: QuerySet[Any]) -> QuerySet[Any]:
        """Narrow loans or fines by who borrowed."""
        if self.filters.member_type is not None:
            queryset = queryset.filter(library_member__member_type=self.filters.member_type)
        if self.filters.class_id is not None:
            queryset = with_active_class(queryset, student_ref="library_member__student_id")
            queryset = queryset.filter(active_class_id=self.filters.class_id)
        return queryset

    def in_period(self, date_field: str) -> Q:
        """Both days count."""
        return Q(**{f"{date_field}__range": (self.filters.start_date, self.filters.end_date)})

    def loans(self) -> QuerySet[Any]:
        loans = readable_under(BookIssue.objects.alive(), self.user, *self.keys, scope=LOAN_SCOPE)
        return self._of_borrowers(
            self._narrowed(
                loans,
                campus="book_copy__campus_id",
                category="book_copy__book_title__book_category_id",
            )
        )

    def fines(self) -> QuerySet[Any]:
        fines = readable_under(LibraryFine.objects.alive(), self.user, *self.keys, scope=FINE_SCOPE)
        return self._of_borrowers(
            self._narrowed(
                fines,
                campus="book_issue__book_copy__campus_id",
                category="book_issue__book_copy__book_title__book_category_id",
            )
        )

    def copies(self) -> QuerySet[Any]:
        copies = readable_under(BookCopy.objects.alive(), self.user, *self.keys, scope=COPY_SCOPE)
        return self._narrowed(copies, campus="campus_id", category="book_title__book_category_id")

    def titles(self) -> QuerySet[Any]:
        """The whole school's catalogue: only a title's copies and loans have a campus."""
        titles = readable_under(BookTitle.objects.alive(), self.user, *self.keys, scope=TITLE_SCOPE)
        if self._category_ids is not None:
            titles = titles.filter(book_category_id__in=self._category_ids)
        return titles

    def active_students(self) -> QuerySet[Any]:
        students = readable_under(active_students(), self.user, *self.keys, scope=STUDENT_SCOPE)
        if self.filters.campus_id is not None:
            students = students.filter(campus_id=self.filters.campus_id)
        return students

    def closed_audits(self) -> QuerySet[Any]:
        audits = readable_under(
            StockAudit.objects.alive().filter(status=StockAuditStatus.CLOSED),
            self.user,
            *self.keys,
            scope=STOCK_AUDIT_SCOPE,
        )
        return self._narrowed(audits, campus="campus_id", category="book_category_id")
