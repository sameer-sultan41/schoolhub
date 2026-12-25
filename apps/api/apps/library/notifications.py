"""Notification trigger for library loans (module doc §12): in-app and email."""

from __future__ import annotations

from uuid import UUID

from apps.library.models import BookIssue, LibraryMember
from apps.student_management.services import portal_guardian_user_ids
from core.notifications.catalog import registry as catalog
from core.notifications.models import NotificationCategory, NotificationChannel
from core.notifications.services import Recipient, notify
from core.notifications.templates import registry as templates
from core.rbac.models import User
from core.tenancy.context import tenant_atomic

BOOK_ISSUED = "library.book-issued"

ISSUED_TITLE_PREFIX = "Library book issued: "
# `Notification.title` and the email subject hold 200 characters, prefix included.
BOOK_TITLE_LENGTH = 200 - len(ISSUED_TITLE_PREFIX)

_ISSUED_VARS = {
    "book.title",
    "copy.accession_no",
    "member.name",
    "loan.issued_on",
    "loan.due_on",
}

catalog.register(
    BOOK_ISSUED,
    template_code=BOOK_ISSUED,
    category=NotificationCategory.LIBRARY,
    channels={NotificationChannel.EMAIL},
    variables=_ISSUED_VARS,
    description="A library copy was issued to a member.",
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


def _shortened(text: str, limit: int) -> str:
    return text if len(text) <= limit else f"{text[: limit - 1]}…"


def _member_recipients(member: LibraryMember) -> list[Recipient]:
    """The member's own account, and a student's guardians who may use the portal."""
    user_ids = {member.user_id}
    if member.student is not None:
        user_ids = {
            member.student.user_id,
            *portal_guardian_user_ids(member.student.pk),
        }
    active = User.objects.filter(
        pk__in=[user_id for user_id in user_ids if user_id is not None],
        tenant_id=member.tenant_id,
        is_active=True,
        deleted_at__isnull=True,
    )
    return [Recipient(user_id=user_id) for user_id in active.values_list("pk", flat=True)]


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
                "book.title": _shortened(loan.book_copy.book_title.title, BOOK_TITLE_LENGTH),
                "copy.accession_no": loan.book_copy.accession_no,
                "member.name": loan.library_member.person_name,
                "loan.issued_on": loan.issued_on.isoformat(),
                "loan.due_on": loan.due_on.isoformat(),
            },
            source_type="book_issue",
            source_id=loan.pk,
        )
