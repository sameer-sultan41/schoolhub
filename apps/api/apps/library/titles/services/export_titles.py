"""The catalogue as rows for a spreadsheet: one per copy, under the import's column names."""

from __future__ import annotations

from collections.abc import Mapping

from django.db.models import Prefetch

from apps.library.models import BookCopy, BookTitle
from apps.library.scoping import COPY_SCOPE, TITLE_SCOPE, readable_under
from apps.library.titles.filters import BookTitleFilterSet
from apps.library.views import CATALOGUE_VIEW
from core.rbac.permissions import AnyOf, RbacUser

COPY_EXPORT_COLUMNS = (
    "accession_no",
    "barcode",
    "campus_code",
    "shelf_location",
    "purchase_date",
    "purchase_price",
    "condition",
    "status",
)


def export_rows(
    *, filters: Mapping[str, object], user: RbacUser, permission: str | AnyOf
) -> list[dict[str, object]]:
    """The titles the list shows for `filters`, with the copies `user` may read and export.

    A title with no such copy is one row with blank copy columns. Two queries, whatever the
    size of the catalogue.
    """
    keys = (CATALOGUE_VIEW, permission)
    copies = readable_under(BookCopy.objects.alive(), user, *keys, scope=COPY_SCOPE)
    titles = readable_under(BookTitle.objects.alive(), user, *keys, scope=TITLE_SCOPE)
    listed = (
        BookTitleFilterSet(filters, queryset=titles)
        .qs.select_related("book_category")
        .prefetch_related(
            Prefetch(
                "copies",
                queryset=copies.select_related("campus").order_by("accession_no"),
                to_attr="exported_copies",
            )
        )
        .order_by("title", "pk")
    )
    return [_row(title, copy) for title in listed for copy in title.exported_copies or [None]]


def _row(title: BookTitle, copy: BookCopy | None) -> dict[str, object]:
    row: dict[str, object] = {
        "title": title.title,
        "subtitle": title.subtitle,
        "authors": title.authors,
        "isbn": title.isbn,
        "publisher": title.publisher,
        "edition": title.edition,
        "publication_year": title.publication_year,
        "language": title.language,
        "category": title.book_category.name if title.book_category else "",
        "description": title.description,
    }
    if copy is None:
        return row | dict.fromkeys(COPY_EXPORT_COLUMNS, "")
    return row | {
        "accession_no": copy.accession_no,
        "barcode": copy.barcode,
        "campus_code": copy.campus.code if copy.campus else "",
        "shelf_location": copy.shelf_location,
        "purchase_date": copy.purchase_date,
        "purchase_price": copy.purchase_price,
        "condition": copy.condition,
        "status": copy.status,
    }
