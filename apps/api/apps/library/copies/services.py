"""Business rules for `book_copies`: numbering, status, and which campus a copy may join."""

from __future__ import annotations

from collections.abc import Set as AbstractSet
from uuid import UUID

from django.db import IntegrityError, transaction

from apps.library.duplicates import duplicates_as_field_errors, violated_constraint
from apps.library.models import COPY_ACCESSION_UNIQUE, BookCopy, BookTitle, CopyStatus
from apps.library.numbering import next_accession_no
from apps.library.serializers import collapse_whitespace
from apps.library.titles.services import lock_title, recount_title
from core.api.exceptions import DomainRuleViolation

ISSUED_BY_LOAN = "A copy becomes issued only through a loan."


def find_copy(code: str) -> BookCopy | None:
    """The school's copy with this barcode, or else with this accession number.

    Not limited to the caller's campuses: a filter on the lookup would let another copy's number
    match instead, so the caller checks the scope of the copy it gets.
    """
    code = collapse_whitespace(code)
    copies = BookCopy.objects.alive().select_related("book_title")
    by_barcode = copies.filter(barcode__iexact=code).first()
    return by_barcode or copies.filter(accession_no__iexact=code).first()


def create_copy(
    *,
    book_title: BookTitle,
    accession_no: str | None = None,
    reserved_numbers: AbstractSet[str] = frozenset(),
    **fields,
) -> BookCopy:
    """Add a copy, numbering it when the caller typed no accession number.

    A generated number is never one of `reserved_numbers`, which are upper case.
    """
    if fields.get("status") == CopyStatus.ISSUED:
        raise DomainRuleViolation({"status": ISSUED_BY_LOAN})
    lock_title(book_title.pk)
    if accession_no:
        with duplicates_as_field_errors():
            copy = BookCopy.objects.create(
                book_title=book_title, accession_no=accession_no, **fields
            )
    else:
        copy = _create_numbered_copy(reserved_numbers, book_title=book_title, **fields)
    recount_title(title_id=book_title.pk)
    return copy


def _create_numbered_copy(reserved_numbers: AbstractSet[str], /, **fields) -> BookCopy:
    """Insert under the next free number. A concurrent request may type that same number first;
    each repeat needs one more such request, so this ends."""
    while True:
        accession_no = next_accession_no(tenant_id=fields["tenant"].pk, reserved=reserved_numbers)
        try:
            with duplicates_as_field_errors(unless=COPY_ACCESSION_UNIQUE):
                return BookCopy.objects.create(accession_no=accession_no, **fields)
        except IntegrityError as error:
            if violated_constraint(error) != COPY_ACCESSION_UNIQUE:
                raise


def update_copy(copy: BookCopy, *, status: str | None = None, **fields) -> BookCopy:
    # Only a merge moves a copy: an edit read before one would write the old title back.
    fields.pop("book_title", None)
    # Status first: it locks the title, which `create_copy` also locks before writing a number.
    if status is not None and status != copy.status:
        set_copy_status(copy=copy, status=status, actor_id=fields["updated_by"])
    for name, value in fields.items():
        setattr(copy, name, value)
    with duplicates_as_field_errors():
        # Only the edited columns: a full save would write back a stale status.
        copy.save(update_fields=[*fields, "updated_at"])
    return copy


@transaction.atomic
def set_copy_status(*, copy: BookCopy, status: str, actor_id: UUID) -> BookCopy:
    """Change a copy's status by hand. `issued` is circulation's: refused both ways here."""
    # The title too: a merge may have moved the copy since the caller read it.
    current, title_id = (
        BookCopy.objects.select_for_update().values_list("status", "book_title_id").get(pk=copy.pk)
    )
    if status == CopyStatus.ISSUED:
        raise DomainRuleViolation({"status": ISSUED_BY_LOAN})
    if current == CopyStatus.ISSUED:
        raise DomainRuleViolation({"status": "This copy is on loan. Return it first."})
    copy.status = status
    copy.updated_by = actor_id
    copy.save(update_fields=["status", "updated_by", "updated_at"])
    recount_title(title_id=title_id)
    return copy
