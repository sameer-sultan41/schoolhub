"""Business rules for `book_copies`: numbering, status, and which campus a copy may join."""

from __future__ import annotations

from uuid import UUID

from django.db import IntegrityError, transaction

from apps.library.duplicates import duplicates_as_field_errors, violated_constraint
from apps.library.models import COPY_ACCESSION_UNIQUE, BookCopy, BookTitle, CopyStatus
from apps.library.numbering import next_accession_no
from apps.library.titles.services import lock_title, recount_title
from core.api.exceptions import DomainRuleViolation
from core.rbac.models import RecordScope
from core.rbac.permissions import AnyOf, RbacUser, scopes_for

ISSUED_BY_LOAN = "A copy becomes issued only through a loan."


def may_place_copy(user: RbacUser, permission: str | AnyOf, campus_id: UUID | None) -> bool:
    """Whether `permission` lets `user` put a copy in this campus, or share it (None).

    The reach the copy list gives the same key: a campus-scoped holder has their own campuses
    and the shared copies.
    """
    scopes = scopes_for(user, permission)
    if RecordScope.ALL in scopes:
        return True
    campuses = {ref for ref in scopes.get(RecordScope.CAMPUS, []) if ref is not None}
    return bool(campuses) and (campus_id is None or campus_id in campuses)


def create_copy(*, book_title: BookTitle, accession_no: str | None = None, **fields) -> BookCopy:
    """Add a copy, numbering it when the caller typed no accession number."""
    if fields.get("status") == CopyStatus.ISSUED:
        raise DomainRuleViolation({"status": ISSUED_BY_LOAN})
    lock_title(book_title.pk)
    if accession_no:
        with duplicates_as_field_errors():
            copy = BookCopy.objects.create(
                book_title=book_title, accession_no=accession_no, **fields
            )
    else:
        copy = _create_numbered_copy(book_title=book_title, **fields)
    recount_title(title_id=book_title.pk)
    return copy


def _create_numbered_copy(**fields) -> BookCopy:
    """Insert under the next free number. A concurrent request may type that same number first;
    each repeat needs one more such request, so this ends."""
    while True:
        accession_no = next_accession_no(tenant_id=fields["tenant"].pk)
        try:
            with duplicates_as_field_errors(unless=COPY_ACCESSION_UNIQUE):
                return BookCopy.objects.create(accession_no=accession_no, **fields)
        except IntegrityError as error:
            if violated_constraint(error) != COPY_ACCESSION_UNIQUE:
                raise


def update_copy(copy: BookCopy, *, status: str | None = None, **fields) -> BookCopy:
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
    current = BookCopy.objects.select_for_update().values_list("status", flat=True).get(pk=copy.pk)
    if status == CopyStatus.ISSUED:
        raise DomainRuleViolation({"status": ISSUED_BY_LOAN})
    if current == CopyStatus.ISSUED:
        raise DomainRuleViolation({"status": "This copy is on loan. Return it first."})
    copy.status = status
    copy.updated_by = actor_id
    copy.save(update_fields=["status", "updated_by", "updated_at"])
    recount_title(title_id=copy.book_title_id)
    return copy
