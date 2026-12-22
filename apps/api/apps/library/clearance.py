"""What the library reports when a student or staff member leaves (ADR-0045).

`LibraryConfig.ready()` registers both checks. A book marked lost is no longer on loan.
"""

from __future__ import annotations

from uuid import UUID

from apps.library.features import FEATURE
from apps.library.models import OPEN_LOAN_STATUSES, BookIssue
from apps.staff_management.models import Staff
from apps.student_management.models import Student
from core.tenancy.features import is_feature_enabled

#: Books named in one blocker; the rest are only counted.
MAX_BOOKS_NAMED = 5


def _unreturned_books(*, tenant_id: UUID, **person: UUID) -> str | None:
    """The books this person still has, as one phrase; None when there are none."""
    if not is_feature_enabled(FEATURE, tenant_id=tenant_id):
        return None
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
    books = _unreturned_books(tenant_id=student.tenant_id, library_member__student_id=student.pk)
    return [] if books is None else [books]


def staff_clearance(staff: Staff) -> list[str]:
    if staff.user_id is None:
        return []
    books = _unreturned_books(tenant_id=staff.tenant_id, library_member__user_id=staff.user_id)
    return [] if books is None else [f"{books}. Each must be returned or marked lost first."]
