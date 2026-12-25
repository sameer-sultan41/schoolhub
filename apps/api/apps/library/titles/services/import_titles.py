"""Bulk catalogue import: a new title with its copies, or one copy of a known title, per row.

The file is read by `core.imports.tabular`. Values are checked by the serializers the catalogue
forms use, so a file and a form accept the same thing.
"""

from __future__ import annotations

import datetime
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any, NamedTuple
from uuid import UUID

from django.db import DataError, IntegrityError
from django.db.models import BooleanField, Func, Q, Value
from rest_framework import serializers
from rest_framework.exceptions import ValidationError

from apps.library.copies.serializers import BookCopySerializer
from apps.library.copies.services import create_copy
from apps.library.models import BookCategory, BookCopy, BookTitle
from apps.library.scoping import may_reach_campus
from apps.library.serializers import collapse_whitespace
from apps.library.titles.serializers import BookTitleSerializer
from apps.library.titles.services.titles import create_title
from apps.library.views import CATALOGUE_IMPORT
from apps.school_organization.models import Campus
from apps.school_organization.services import campuses_by_code
from core.api.exceptions import DomainRuleViolation
from core.exports.tabular import undo_spreadsheet_safe
from core.imports.tabular import ROW_NUMBER_KEY, ImportFileError
from core.rbac.models import User
from core.tenancy.context import tenant_atomic
from core.tenancy.models import Tenant

TITLE_COLUMNS = (
    "title",
    "authors",
    "subtitle",
    "isbn",
    "publisher",
    "edition",
    "publication_year",
    "language",
    "description",
)
COPY_COLUMNS = (
    "accession_no",
    "barcode",
    "shelf_location",
    "purchase_date",
    "purchase_price",
    "condition",
)
REQUIRED_IMPORT_COLUMNS = ("title", "authors")

#: The most copies one row can add: a typing slip must not create thousands of numbered copies.
MAX_COPIES_PER_ROW = 100

#: The most copies one file can ask for, checked before its first row is saved.
MAX_COPIES_PER_FILE = 10_000

ACCESSION_TAKEN = "A copy with this accession number is already in the library."
TITLE_TAKEN = "This title is already in the catalogue. Give an accession number to add a copy."

# The file's column for a field the services name differently.
_COLUMN_FOR_FIELD = {"book_category_id": "category", "book_title_id": "title"}


class _TitleColumns(BookTitleSerializer):
    class Meta:
        model = BookTitle
        fields = TITLE_COLUMNS

    def school_today(self) -> datetime.date:
        return self.context["today"]


class _CopyColumns(BookCopySerializer):
    copies = serializers.IntegerField(
        required=False, default=1, min_value=1, max_value=MAX_COPIES_PER_ROW
    )

    class Meta:
        model = BookCopy
        fields = (*COPY_COLUMNS, "copies")
        extra_kwargs = {"accession_no": {"required": False}}

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if attrs["copies"] > 1:
            for column in ("accession_no", "barcode"):
                if attrs.get(column):
                    raise ValidationError({column: ["Only a row that adds one copy can set this."]})
        return attrs


@dataclass(frozen=True)
class ImportContext:
    """What every row needs, read once per file."""

    tenant: Tenant
    actor_id: UUID
    today: datetime.date
    campuses: dict[str, Campus]
    #: The campuses the importer may add copies to; None is a copy every campus shares.
    reachable_campus_ids: frozenset[UUID | None]
    #: By normalised name. Two branches of the tree may each hold the same name.
    categories: dict[str, list[BookCategory]]
    #: Every accession number typed in the file, upper case: a generated number is none of these.
    typed_numbers: frozenset[str]


class RowOutcome(NamedTuple):
    """Both None when the row was added; otherwise its `{"row", "field", "issue"}` report."""

    error: dict[str, str] | None = None
    skipped: dict[str, str] | None = None


def _text(row: dict[str, str], column: str) -> str:
    return undo_spreadsheet_safe(row.get(column) or "").strip()


def _category_key(name: str) -> str:
    return collapse_whitespace(name).casefold()


def assert_copies_within_limit(rows: Iterable[dict[str, str]]) -> None:
    field = _CopyColumns().fields["copies"]
    wanted = 0
    for row in rows:
        text = _text(row, "copies")
        try:
            wanted += field.run_validation(text) if text else 1
        except ValidationError:
            continue  # adds no copy; its row reports the error
    if wanted > MAX_COPIES_PER_FILE:
        raise ImportFileError(
            f"The file asks for {wanted} copies; one file can add at most {MAX_COPIES_PER_FILE}. "
            "Split it into smaller files."
        )


def load_import_context(
    rows: Sequence[dict[str, str]], *, tenant_id: UUID, actor_id: UUID
) -> ImportContext:
    codes = {_text(row, "campus_code") for row in rows}
    # Rows that will be refused count too: the number is on a book the school still has to add.
    typed = {collapse_whitespace(_text(row, "accession_no")).upper() for row in rows}
    # An unprintable code matches no campus, and PostgreSQL refuses a NUL in the query itself.
    campuses = campuses_by_code(
        (code for code in codes if code and code.isprintable()), tenant_id=tenant_id
    )
    with tenant_atomic(tenant_id):
        tenant = Tenant.objects.get(pk=tenant_id)
        importer = User.objects.get(pk=actor_id)
        categories: dict[str, list[BookCategory]] = {}
        for category in BookCategory.objects.alive():
            categories.setdefault(_category_key(category.name), []).append(category)
        campus_ids: list[UUID | None] = [None, *(campus.pk for campus in campuses.values())]
        reachable = frozenset(
            campus_id
            for campus_id in campus_ids
            if may_reach_campus(importer, CATALOGUE_IMPORT, campus_id)
        )
    return ImportContext(
        tenant=tenant,
        actor_id=actor_id,
        today=tenant.local_date(),
        campuses=campuses,
        reachable_campus_ids=reachable,
        categories=categories,
        typed_numbers=frozenset(typed - {""}),
    )


def import_title_row(*, row: dict[str, str], context: ImportContext) -> RowOutcome:
    """Add one row in its own transaction: its title and its copies are saved together or not
    at all, and a refused row leaves the others alone."""

    def report(field: str, issue: str) -> dict[str, str]:
        # A message may quote the cell, and a JSON column cannot hold a NUL.
        return {"row": row[ROW_NUMBER_KEY], "field": field, "issue": issue.replace("\x00", "")}

    try:
        title_fields = _title_fields(row, context)
        copy_fields = _copy_fields(row)
        with tenant_atomic(context.tenant.pk):
            # One row at a time per school, so a second import of the file finds this title.
            # The first lock taken: a plan change holds this row while it waits for others.
            Tenant.objects.select_for_update(no_key=True).get(pk=context.tenant.pk)
            skipped = _add_row(row, title_fields, copy_fields, context)
    except (ValidationError, DomainRuleViolation) as refusal:
        return RowOutcome(error=report(*_first_issue(refusal.detail)))
    except IntegrityError, DataError:
        return RowOutcome(error=report("non_field", "A value in this row could not be saved."))
    return RowOutcome() if skipped is None else RowOutcome(skipped=report(*skipped))


def _first_issue(detail: Any) -> tuple[str, str]:
    named = isinstance(detail, dict)
    field, issues = next(iter(detail.items())) if named else ("non_field", detail)
    issue = issues[0] if isinstance(issues, list) else issues
    return _COLUMN_FOR_FIELD.get(field, field), str(issue)


def _filled(row: dict[str, str], columns: Iterable[str]) -> dict[str, str]:
    """The row's non-blank cells; a blank one keeps the column's default."""
    return {column: text for column in columns if (text := _text(row, column))}


def _title_fields(row: dict[str, str], context: ImportContext) -> dict[str, Any]:
    checked = _TitleColumns(data=_filled(row, TITLE_COLUMNS), context={"today": context.today})
    checked.is_valid(raise_exception=True)
    return dict(checked.validated_data)


def _category(row: dict[str, str], context: ImportContext) -> BookCategory | None:
    name = _text(row, "category")
    if not name:
        return None
    matches = context.categories.get(_category_key(name), [])
    if not matches:
        raise ValidationError({"category": [f"No category named '{name}'. Add it first."]})
    if len(matches) > 1:
        raise ValidationError(
            {"category": [f"More than one category is named '{name}'. Leave it blank here."]}
        )
    return matches[0]


def _copy_fields(row: dict[str, str]) -> dict[str, Any]:
    cells = _filled(row, (*COPY_COLUMNS, "copies"))
    if "condition" in cells:
        cells["condition"] = cells["condition"].lower()
    checked = _CopyColumns(data=cells)
    checked.is_valid(raise_exception=True)
    return dict(checked.validated_data)


def _campus(row: dict[str, str], context: ImportContext) -> Campus | None:
    code = _text(row, "campus_code")
    campus = context.campuses.get(code)
    if code and campus is None:
        raise ValidationError({"campus_code": [f"No campus with code '{code}'."]})
    if (campus.pk if campus else None) not in context.reachable_campus_ids:
        raise ValidationError({"campus_code": ["You cannot put a copy in this campus."]})
    return campus


def _add_row(
    row: dict[str, str],
    title_fields: dict[str, Any],
    copy_fields: dict[str, Any],
    context: ImportContext,
) -> tuple[str, str] | None:
    """Add the row's copies, and its title when it is new; the column and reason if it is skipped.

    An existing title is never edited, and without an accession number it gets no copies, so
    importing the same file again adds nothing, even after its titles were merged.
    """
    accession_no = copy_fields.get("accession_no")
    # Deleted copies included: a number is never used again.
    if accession_no and BookCopy.objects.filter(accession_no__iexact=accession_no).exists():
        return "accession_no", ACCESSION_TAKEN
    title = _existing_title(title_fields)
    if title is not None and not accession_no:
        return "title", TITLE_TAKEN

    # Only now: an exported row may name a category two parents share, or a deleted campus.
    category = _category(row, context)
    campus = _campus(row, context)
    owner: dict[str, Any] = {
        "tenant": context.tenant,
        "created_by": context.actor_id,
        "updated_by": context.actor_id,
    }
    if title is None:
        title = create_title(**title_fields, book_category=category, **owner)
    copies = copy_fields.pop("copies")
    for _ in range(copies):
        create_copy(
            book_title=title,
            campus=campus,
            reserved_numbers=context.typed_numbers,
            **copy_fields,
            **owner,
        )
    return None


class _TitleIs(Func):
    """The title is this text, whatever its case. `title_upper` exists only in the database."""

    template = '("book_titles"."title_upper" = UPPER(%(expressions)s))'
    output_field = BooleanField()


def _existing_title(fields: dict[str, Any]) -> BookTitle | None:
    """The live title a row names: by ISBN, or without one by title, authors and edition.

    When none matches, the title that a merged one matching the row was merged into.
    """
    if isbn := fields.get("isbn"):
        named = Q(isbn=isbn)
    else:
        named = Q(
            _TitleIs(Value(fields["title"])),
            authors__iexact=fields["authors"],
            edition__iexact=fields.get("edition", ""),
        )
    title = BookTitle.objects.alive().filter(named).order_by("created_at", "pk").first()
    if title is not None:
        return title
    merged = (
        BookTitle.objects.filter(
            named, merged_into__isnull=False, merged_into__deleted_at__isnull=True
        )
        .select_related("merged_into")
        .order_by("-deleted_at", "pk")
        .first()
    )
    return merged.merged_into if merged is not None else None
