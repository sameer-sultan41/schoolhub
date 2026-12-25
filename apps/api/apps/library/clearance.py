"""What the library reports when a student or staff member leaves (ADR-0045).

`LibraryConfig.ready()` registers both checks. A book marked lost is no longer on loan,
but its fine counts until it is settled. Staff are never fined.
"""

from __future__ import annotations

from uuid import UUID

from apps.library.features import FEATURE
from apps.library.fines.services import unsettled_fines_phrase
from apps.library.models import OPEN_LOAN_STATUSES, BookIssue
from apps.staff_management.models import Staff
from apps.student_management.models import Student
from core.tenancy.features import is_feature_enabled

#: Books named in one blocker; the rest are only counted.
MAX_BOOKS_NAMED = 5


def _unreturned_books(**person: UUID) -> str | None:
    """The books this person still has, as one phrase; None when there are none."""
    books = list(
        BookIssue.objects.alive()
        .filter(status__in=OPEN_LOAN_STATUSES, **person)
        .order_by("due_on", "book_copy__accession_no")
        .values_list("book_copy__book_title__title", "book_copy__accession_no")
    )
    if not books:
        return None
    named = ", ".join(f"{title} ({number})" for title, number in books[:MAX_BOOKS_NAMED])
    hidden = len(books) - MAX_BOOKS_NAMED
    more = f" and {hidden} more" if hidden > 0 else ""
    noun = "book" if len(books) == 1 else "books"
    return f"{len(books)} library {noun} not returned: {named}{more}"


def student_clearance(student: Student) -> list[str]:
    if not is_feature_enabled(FEATURE, tenant_id=student.tenant_id):
        return []
    books = _unreturned_books(library_member__student_id=student.pk)
    fines = unsettled_fines_phrase(student.pk)
    return [phrase for phrase in (books, fines) if phrase is not None]


def staff_clearance(staff: Staff) -> list[str]:
    if staff.user_id is None or not is_feature_enabled(FEATURE, tenant_id=staff.tenant_id):
        return []
    books = _unreturned_books(library_member__user_id=staff.user_id)
    return [] if books is None else [f"{books}. Each must be returned or marked lost first."]
