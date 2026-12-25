"""The library's nightly job (module doc §5): overdue loans, their fines, and loan notices."""

from __future__ import annotations

import datetime
import logging
import uuid
from functools import partial

from celery import shared_task
from django.db import transaction
from django.db.models import Q, QuerySet
from django.utils import timezone

from apps.library import notifications
from apps.library.circulation.services import loan_status_filter, school_today
from apps.library.features import FEATURE
from apps.library.fines.services import sync_overdue_fines
from apps.library.models import BookIssue, LibraryMember, LoanStatus
from apps.library.settings.services import library_settings
from core.tenancy.context import tenant_atomic
from core.tenancy.features import is_feature_enabled
from core.tenancy.maintenance import for_each_tenant
from core.tenancy.models import Tenant

logger = logging.getLogger(__name__)

#: Loans locked by one transaction. Small, so a librarian returning a book waits briefly.
LOAN_BATCH_SIZE = 200


class OverdueRunIncomplete(Exception):
    """Some of a school's batches failed; each one is already logged."""


@shared_task
def run_library_overdue() -> dict[str, int]:
    return for_each_tenant(update_tenant_loans, job="library-overdue", atomic=False)


def update_tenant_loans(tenant_id: uuid.UUID) -> int:
    """Bring one school's loans up to its own today, a short transaction per batch.

    Returns the loans and fines changed. Everything is computed from the dates, so the next run
    corrects statuses and fines after a missed night, and a second run on the same day changes
    nothing. A reminder due on a missed night is not sent later.

    One failing batch is logged and the later ones still run; then `OverdueRunIncomplete` is
    raised so `for_each_tenant` counts the school as failed.
    """
    with tenant_atomic(tenant_id):
        # Staff of a suspended school cannot record a return, so its families are not fined.
        if not Tenant.objects.get(pk=tenant_id).is_operational:
            return 0
        if not is_feature_enabled(FEATURE, tenant_id=tenant_id):
            return 0
        today = school_today()
        reminder_days = library_settings().reminder_days_before
    reminder_dates = [today + datetime.timedelta(days=days) for days in reminder_days]
    affected = batches = failed = 0
    last_id: uuid.UUID | None = None
    while True:
        # Read apart from the update, so a failing batch still tells where the next one starts.
        with tenant_atomic(tenant_id):
            page = next_loans(today=today, reminder_dates=reminder_dates, after=last_id)
        if not page:
            break
        batches += 1
        first_id, last_id = page[0][0], page[-1][0]
        try:
            with tenant_atomic(tenant_id):
                affected += update_loan_batch(
                    tenant_id, page, today=today, reminder_dates=reminder_dates
                )
        except Exception:
            failed += 1
            logger.exception(
                "library-overdue batch failed for tenant %s, loans %s to %s; continuing",
                tenant_id,
                first_id,
                last_id,
            )
    if failed:
        raise OverdueRunIncomplete(f"{failed} of {batches} loan batch(es) could not be updated")
    return affected


def loans_to_update(
    *, today: datetime.date, reminder_dates: list[datetime.date]
) -> QuerySet[BookIssue]:
    """Open loans that are past due, or due on a reminder date."""
    return BookIssue.objects.alive().filter(
        loan_status_filter(LoanStatus.OVERDUE, today)
        | (loan_status_filter(LoanStatus.ISSUED, today) & Q(due_on__in=reminder_dates)),
        returned_on__isnull=True,
    )


def next_loans(
    *, today: datetime.date, reminder_dates: list[datetime.date], after: uuid.UUID | None
) -> list[tuple[uuid.UUID, uuid.UUID]]:
    """The next batch by primary key, unlocked: each loan's id and its member's."""
    loans = loans_to_update(today=today, reminder_dates=reminder_dates)
    if after is not None:
        loans = loans.filter(pk__gt=after)
    return list(loans.order_by("pk").values_list("pk", "library_member_id")[:LOAN_BATCH_SIZE])


def update_loan_batch(
    tenant_id: uuid.UUID,
    page: list[tuple[uuid.UUID, uuid.UUID]],
    *,
    today: datetime.date,
    reminder_dates: list[datetime.date],
) -> int:
    """Lock and update one page of `next_loans`, then queue its notices.

    Members are locked before loans, as a return or renewal does: raising a fine takes a lock on
    its member, so locking loans alone could deadlock with one.
    """
    member_ids = {member_id for _, member_id in page}
    # Evaluated for its locks.
    list(
        LibraryMember.objects.select_for_update()
        .filter(pk__in=member_ids)
        .order_by("pk")
        .values_list("pk", flat=True)
    )
    # The filters run again under the lock, so a loan returned or renewed meanwhile is left out.
    loans = list(
        loans_to_update(today=today, reminder_dates=reminder_dates)
        .select_for_update(of=("self",))
        .select_related("library_member")
        .filter(pk__in=[loan_id for loan_id, _ in page])
        .order_by("pk")
    )

    past_due = [loan for loan in loans if loan.due_on < today]
    newly_overdue = [loan.pk for loan in past_due if loan.status == LoanStatus.ISSUED]
    reminders = [
        loan.pk for loan in loans if loan.due_on >= today and loan.last_notified_on != today
    ]
    now = timezone.now()
    if newly_overdue:
        BookIssue.objects.filter(pk__in=newly_overdue).update(
            status=LoanStatus.OVERDUE, last_notified_on=today, updated_at=now
        )
    if reminders:
        BookIssue.objects.filter(pk__in=reminders).update(last_notified_on=today, updated_at=now)
    fines = sync_overdue_fines(issues=past_due, as_of=today)

    if newly_overdue or reminders:
        pending = fines.pending
        overdue = {pk: pending[pk].amount if pk in pending else None for pk in newly_overdue}
        transaction.on_commit(
            partial(
                notifications.notify_due_loans,
                tenant_id=tenant_id,
                reminders=reminders,
                overdue=overdue,
            ),
            robust=True,
        )
    return len(newly_overdue) + len(reminders) + fines.changed
