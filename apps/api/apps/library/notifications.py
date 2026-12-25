"""Notification triggers for library loans and fines (module doc §12): in-app and email."""

from __future__ import annotations

import logging
from collections.abc import Collection, Iterable, Mapping
from decimal import Decimal
from uuid import UUID

from apps.library.models import OPEN_LOAN_STATUSES, BookIssue, LibraryFine, LibraryMember
from apps.student_management.services import portal_guardian_user_ids_by_student
from core.notifications.catalog import registry as catalog
from core.notifications.models import NotificationCategory, NotificationChannel
from core.notifications.services import Recipient, notify
from core.notifications.templates import registry as templates
from core.rbac.models import User
from core.tenancy.context import tenant_atomic

logger = logging.getLogger(__name__)

BOOK_ISSUED = "library.book-issued"
DUE_REMINDER = "library.due-reminder"
OVERDUE_FINE = "library.overdue-fine"
FINE_POSTED = "library.fine-posted"

ISSUED_TITLE_PREFIX = "Library book issued: "
# `Notification.title` and the email subject hold 200 characters, prefix included.
BOOK_TITLE_LENGTH = 200 - len(ISSUED_TITLE_PREFIX)
FINE_TITLE_PREFIX = "Library fine: "
FINE_BOOK_TITLE_LENGTH = 200 - len(FINE_TITLE_PREFIX)
REMINDER_TITLE_PREFIX = "Library book due: "
REMINDER_BOOK_TITLE_LENGTH = 200 - len(REMINDER_TITLE_PREFIX)
OVERDUE_TITLE_PREFIX = "Library book overdue: "
OVERDUE_BOOK_TITLE_LENGTH = 200 - len(OVERDUE_TITLE_PREFIX)

_ISSUED_VARS = {
    "book.title",
    "copy.accession_no",
    "member.name",
    "loan.issued_on",
    "loan.due_on",
}
_FINE_VARS = {
    "book.title",
    "copy.accession_no",
    "member.name",
    "fine.type",
    "fine.amount",
}
_REMINDER_VARS = {"book.title", "copy.accession_no", "member.name", "loan.due_on"}
# `fine.note` is a whole sentence, or empty when nothing is charged.
_OVERDUE_VARS = {*_REMINDER_VARS, "fine.note"}

catalog.register(
    BOOK_ISSUED,
    template_code=BOOK_ISSUED,
    category=NotificationCategory.LIBRARY,
    channels={NotificationChannel.EMAIL},
    variables=_ISSUED_VARS,
    description="A library copy was issued to a member.",
)

catalog.register(
    FINE_POSTED,
    template_code=FINE_POSTED,
    category=NotificationCategory.LIBRARY,
    channels={NotificationChannel.EMAIL},
    variables=_FINE_VARS,
    description="A library fine was added to a student's fees.",
)

catalog.register(
    DUE_REMINDER,
    template_code=DUE_REMINDER,
    category=NotificationCategory.LIBRARY,
    channels={NotificationChannel.EMAIL},
    variables=_REMINDER_VARS,
    description="A borrowed library book is due soon.",
)

catalog.register(
    OVERDUE_FINE,
    template_code=OVERDUE_FINE,
    category=NotificationCategory.LIBRARY,
    channels={NotificationChannel.EMAIL},
    variables=_OVERDUE_VARS,
    description="A borrowed library book became overdue.",
)

for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        BOOK_ISSUED,
        channel=_channel,
        subject=ISSUED_TITLE_PREFIX + "{{ book.title }}",
        body=(
            "{{ book.title }} (accession number {{ copy.accession_no }}) was issued to "
            "{{ member.name }} on {{ loan.issued_on }}. Please return it by {{ loan.due_on }}."
        ),
        variables=_ISSUED_VARS,
    )
    templates.register(
        FINE_POSTED,
        channel=_channel,
        subject=FINE_TITLE_PREFIX + "{{ book.title }}",
        body=(
            "{{ member.name }} has a library fine of {{ fine.amount }} ({{ fine.type }}) for "
            "{{ book.title }} (accession number {{ copy.accession_no }}). It will be on the next "
            "fee invoice."
        ),
        variables=_FINE_VARS,
    )
    templates.register(
        DUE_REMINDER,
        channel=_channel,
        subject=REMINDER_TITLE_PREFIX + "{{ book.title }}",
        body=(
            "{{ book.title }} (accession number {{ copy.accession_no }}), borrowed by "
            "{{ member.name }}, is due on {{ loan.due_on }}."
        ),
        variables=_REMINDER_VARS,
    )
    templates.register(
        OVERDUE_FINE,
        channel=_channel,
        subject=OVERDUE_TITLE_PREFIX + "{{ book.title }}",
        body=(
            "{{ book.title }} (accession number {{ copy.accession_no }}), borrowed by "
            "{{ member.name }}, was due on {{ loan.due_on }} and is overdue. Please return it."
            "{{ fine.note }}"
        ),
        variables=_OVERDUE_VARS,
    )


def shortened(text: str, limit: int) -> str:
    return text if len(text) <= limit else f"{text[: limit - 1]}…"


def _recipients_by_member(
    members: Iterable[LibraryMember], *, tenant_id: UUID
) -> dict[UUID, list[Recipient]]:
    """Each member's own account, and a student's guardians who may use the portal."""
    by_id = {member.pk: member for member in members}
    guardians = portal_guardian_user_ids_by_student(
        [member.student_id for member in by_id.values() if member.student_id is not None]
    )
    accounts: dict[UUID, set[UUID | None]] = {}
    for member in by_id.values():
        accounts[member.pk] = {member.user_id}
        if member.student is not None:
            accounts[member.pk] = {
                member.student.user_id,
                *guardians.get(member.student.pk, []),
            }
    wanted = {user_id for ids in accounts.values() for user_id in ids if user_id is not None}
    active = set(
        User.objects.filter(
            pk__in=wanted, tenant_id=tenant_id, is_active=True, deleted_at__isnull=True
        ).values_list("pk", flat=True)
    )
    return {
        member_id: [Recipient(user_id=user_id) for user_id in active & ids]
        for member_id, ids in accounts.items()
    }


def _member_recipients(member: LibraryMember) -> list[Recipient]:
    return _recipients_by_member([member], tenant_id=member.tenant_id)[member.pk]


def notify_book_issued(*, tenant_id: UUID, issue_id: UUID) -> None:
    """Runs after the loan commits, so it opens its own tenant transaction."""
    with tenant_atomic(tenant_id):
        loan = BookIssue.objects.select_related(
            "book_copy__book_title", "library_member__student"
        ).get(pk=issue_id)
        recipients = _member_recipients(loan.library_member)
        if not recipients:
            return
        notify(
            BOOK_ISSUED,
            tenant_id=tenant_id,
            recipients=recipients,
            context={
                "book.title": shortened(loan.book_copy.book_title.title, BOOK_TITLE_LENGTH),
                "copy.accession_no": loan.book_copy.accession_no,
                "member.name": loan.library_member.person_name,
                "loan.issued_on": loan.issued_on.isoformat(),
                "loan.due_on": loan.due_on.isoformat(),
            },
            source_type="book_issue",
            source_id=loan.pk,
        )


def notify_fine_posted(*, tenant_id: UUID, fine_id: UUID) -> None:
    """Runs after the posting commits, so it opens its own tenant transaction."""
    with tenant_atomic(tenant_id):
        fine = LibraryFine.objects.select_related(
            "book_issue__book_copy__book_title", "library_member__student"
        ).get(pk=fine_id)
        recipients = _member_recipients(fine.library_member)
        if not recipients:
            return
        copy = fine.book_issue.book_copy
        notify(
            FINE_POSTED,
            tenant_id=tenant_id,
            recipients=recipients,
            context={
                "book.title": shortened(copy.book_title.title, FINE_BOOK_TITLE_LENGTH),
                "copy.accession_no": copy.accession_no,
                "member.name": fine.library_member.person_name,
                "fine.type": fine.get_fine_type_display().lower(),
                "fine.amount": str(fine.amount),
            },
            source_type="library_fine",
            source_id=fine.pk,
        )


def notify_due_loans(
    *, tenant_id: UUID, reminders: Collection[UUID], overdue: Mapping[UUID, Decimal | None]
) -> None:
    """One notice per loan of a nightly batch, after it commits.

    `overdue` maps each newly overdue loan to its fine so far, or None when nothing is charged.
    A loan returned or lost since then is left out. One loan's failure is logged and the others
    are still sent.
    """
    with tenant_atomic(tenant_id):
        loans = list(
            BookIssue.objects.select_related(
                "book_copy__book_title", "library_member__student", "library_member__user"
            )
            .filter(
                pk__in=[*reminders, *overdue],
                status__in=OPEN_LOAN_STATUSES,
                returned_on__isnull=True,
            )
            .order_by("pk")
        )
        recipients = _recipients_by_member(
            [loan.library_member for loan in loans], tenant_id=tenant_id
        )
    for loan in loans:
        if not recipients[loan.library_member_id]:
            continue
        try:
            with tenant_atomic(tenant_id):
                _notify_due_loan(
                    loan,
                    recipients=recipients[loan.library_member_id],
                    is_overdue=loan.pk in overdue,
                    fine=overdue.get(loan.pk),
                )
        except Exception:
            logger.exception("library notice failed for loan %s", loan.pk)


def _notify_due_loan(
    loan: BookIssue, *, recipients: list[Recipient], is_overdue: bool, fine: Decimal | None
) -> None:
    limit = OVERDUE_BOOK_TITLE_LENGTH if is_overdue else REMINDER_BOOK_TITLE_LENGTH
    context: dict[str, object] = {
        "book.title": shortened(loan.book_copy.book_title.title, limit),
        "copy.accession_no": loan.book_copy.accession_no,
        "member.name": loan.library_member.person_name,
        "loan.due_on": loan.due_on.isoformat(),
    }
    if is_overdue:
        context["fine.note"] = "" if fine is None else f" The fine so far is {fine:.2f}."
    notify(
        OVERDUE_FINE if is_overdue else DUE_REMINDER,
        tenant_id=loan.tenant_id,
        recipients=recipients,
        context=context,
        source_type="book_issue",
        source_id=loan.pk,
    )
