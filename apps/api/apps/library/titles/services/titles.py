"""Business rules for `book_titles`: search, the two copy counts, and when a title may go."""

from __future__ import annotations

from uuid import UUID

from django.db.models import BooleanField, Count, Func, Q, QuerySet, Value
from rest_framework.exceptions import ValidationError

from apps.library.categories.services import lock_category
from apps.library.duplicates import duplicates_as_field_errors
from apps.library.isbn import normalise_isbn
from apps.library.models import NOT_HELD_STATUSES, BookCopy, BookTitle, CopyStatus
from apps.library.serializers import collapse_whitespace
from core.api.exceptions import Conflict


class _SearchVector(Func):
    """Compiles to the expression `book_titles_search_idx` indexes; keep the two identical."""

    template = "to_tsvector('simple', %(expressions)s)"
    arg_joiner = " || ' ' || "


class _SearchQuery(Func):
    template = "to_tsquery('simple', %(expressions)s)"


class _Matches(Func):
    template = "(%(expressions)s)"
    arg_joiner = " @@ "
    output_field = BooleanField()


def _prefix_query(term: str) -> str:
    """Every word of `term` as a quoted prefix, so PostgreSQL splits it as it split the title.

    Quoting also makes tsquery operators in `term` plain text.
    """
    words = [word.replace("\\", "\\\\").replace("'", "''") for word in term.split()]
    return " & ".join(f"'{word}':*" for word in words)


def search_titles(queryset: QuerySet[BookTitle], term: str) -> QuerySet[BookTitle]:
    """Titles whose title, subtitle and authors hold every word of `term` as a prefix, or whose
    ISBN, or a copy's barcode or accession number, is exactly `term`."""
    words = collapse_whitespace(term)
    if not words:
        return queryset
    # Resolved first, not as a subquery: OR-ing a subquery would rule out every index.
    copies = BookCopy.objects.alive().filter(
        Q(accession_no__iexact=words) | Q(barcode__iexact=words)
    )
    title_ids = list(copies.values_list("book_title_id", flat=True))
    matches = _Matches(
        _SearchVector("title", "subtitle", "authors"),
        _SearchQuery(Value(_prefix_query(words))),
    )
    found = Q(matches) | Q(pk__in=title_ids)
    # A term of dashes normalises to "", which every title without an ISBN holds.
    if isbn := normalise_isbn(words):
        found |= Q(isbn=isbn)
    return queryset.filter(found)


def lock_title(title_id: UUID) -> BookTitle:
    """Hold a title a new copy will point at, so it cannot be deleted before that copy exists."""
    title = BookTitle.objects.alive().select_for_update().filter(pk=title_id).first()
    if title is None:
        raise ValidationError({"book_title_id": ["This title no longer exists."]})
    return title


def recount_title(*, title_id: UUID) -> None:
    """Rewrite a title's copy counts from its copies.

    The lock comes before the count, so two concurrent status changes cannot each store a count
    that misses the other. A caller holding a copy's lock takes it first: copy, then title.
    """
    BookTitle.objects.select_for_update().get(pk=title_id)
    copies = BookCopy.objects.alive().filter(book_title_id=title_id)
    counts = copies.aggregate(
        total_copies=Count("pk", filter=~Q(status__in=NOT_HELD_STATUSES)),
        available_copies=Count("pk", filter=Q(status=CopyStatus.AVAILABLE)),
    )
    BookTitle.objects.filter(pk=title_id).update(**counts)


def create_title(**fields) -> BookTitle:
    category = fields.get("book_category")
    if category is not None:
        lock_category(category, field="book_category_id")
    with duplicates_as_field_errors():
        return BookTitle.objects.create(**fields)


def update_title(title: BookTitle, /, **fields) -> BookTitle:
    category = fields.get("book_category")
    if category is not None and category.pk != title.book_category_id:
        lock_category(category, field="book_category_id")
    for name, value in fields.items():
        setattr(title, name, value)
    with duplicates_as_field_errors():
        # Only the edited columns: a full save would write back stale copy counts.
        title.save(update_fields=[*fields, "updated_at"])
    return title


def assert_title_has_no_copies(title: BookTitle) -> None:
    """Refuse deleting a title with any copy, a withdrawn one included: its loans name it."""
    lock_title(title.pk)
    if BookCopy.objects.alive().filter(book_title=title).exists():
        raise Conflict("This title has copies, so it cannot be deleted.")
