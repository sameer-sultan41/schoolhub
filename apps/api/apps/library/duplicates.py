"""Report a duplicate the database refuses as an error on the request field that caused it.

The unique index decides, never a query beforehand: two concurrent requests both pass a query.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager

from django.db import IntegrityError, transaction
from rest_framework.exceptions import ValidationError

from apps.library.models import (
    CATEGORY_NAME_UNIQUE,
    COPY_ACCESSION_UNIQUE,
    COPY_BARCODE_UNIQUE,
    MEMBER_NO_UNIQUE,
    MEMBER_STUDENT_UNIQUE,
    MEMBER_USER_UNIQUE,
    TITLE_ISBN_UNIQUE,
)

_FIELD_ERRORS = {
    CATEGORY_NAME_UNIQUE: ("name", "A category with this name already exists here."),
    TITLE_ISBN_UNIQUE: ("isbn", "Another title already has this ISBN."),
    COPY_ACCESSION_UNIQUE: ("accession_no", "Another copy already has this accession number."),
    COPY_BARCODE_UNIQUE: ("barcode", "Another copy already has this barcode."),
    MEMBER_NO_UNIQUE: ("member_no", "Another member already has this number. Try again."),
    MEMBER_STUDENT_UNIQUE: ("student_id", "This student is already a library member."),
    MEMBER_USER_UNIQUE: ("user_id", "This person is already a library member."),
}


def violated_constraint(error: IntegrityError) -> str | None:
    return getattr(getattr(error.__cause__, "diag", None), "constraint_name", None)


@contextmanager
def duplicates_as_field_errors(*, unless: str | None = None) -> Iterator[None]:
    """Run one write in a savepoint, so a refused duplicate leaves the transaction usable.

    A violation of the constraint `unless` names stays an IntegrityError, for the caller to handle.
    """
    try:
        with transaction.atomic():
            yield
    except IntegrityError as error:
        constraint = violated_constraint(error)
        field_error = _FIELD_ERRORS.get(constraint or "")
        if field_error is None or constraint == unless:
            raise
        field, message = field_error
        raise ValidationError({field: [message]}) from error
