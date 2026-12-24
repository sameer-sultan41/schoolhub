"""The library's nightly job (overdue loans, their fines, loan notices) and its file jobs:
catalogue import and export, and copy labels."""

from __future__ import annotations

import base64
import datetime
import logging
import uuid
from functools import partial

from celery import shared_task
from django.db import transaction
from django.db.models import Q, QuerySet
from django.utils import timezone

from apps.library import notifications, uploads
from apps.library.circulation.services import loan_status_filter, school_today
from apps.library.features import FEATURE
from apps.library.fines.services import sync_overdue_fines
from apps.library.labels import render_labels_pdf
from apps.library.models import BookIssue, LibraryMember, LoanStatus
from apps.library.settings.services import library_settings
from apps.library.titles.services.export_titles import export_rows
from apps.library.titles.services.import_titles import (
    REQUIRED_IMPORT_COLUMNS,
    assert_copies_within_limit,
    import_title_row,
    load_import_context,
)
from core.exports import tabular
from core.exports.scope import MISSING_SCOPE_PERMISSION, job_scope_permission
from core.files.services import create_ready_file
from core.imports.tabular import ImportFileError, parse_rows
from core.jobs.services import (
    claim_queued_job,
    mark_failed,
    mark_succeeded,
    update_progress_if_due,
)
from core.rbac.models import User
from core.tenancy.context import tenant_atomic
from core.tenancy.features import is_feature_enabled
from core.tenancy.maintenance import for_each_tenant
from core.tenancy.models import Tenant
from core.tenancy.tasks import TenantAwareTask

logger = logging.getLogger(__name__)

#: Loans locked by one transaction. Small, so a librarian returning a book waits briefly.
LOAN_BATCH_SIZE = 200

# A job's error is shown to the user, so an unexpected failure's own text never is.
IMPORT_FAILED = "The import stopped unexpectedly. Rows already imported are kept."
EXPORT_FAILED = "The export could not be built. Request it again."
LABELS_FAILED = "The labels could not be printed. Request them again."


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


@shared_task(base=TenantAwareTask, bind=True)
def import_titles_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """`POST /book-titles:import`'s job. Each row commits on its own."""
    tenant = uuid.UUID(tenant_id)
    job = claim_queued_job(tenant_id=tenant, job_id=job_id)
    if job is None:
        return
    try:
        rows = parse_rows(
            filename=job.payload["filename"],
            data=base64.b64decode(job.payload["content_base64"]),
            required_columns=REQUIRED_IMPORT_COLUMNS,
        )
        assert_copies_within_limit(rows)
        context = load_import_context(rows, tenant_id=tenant, actor_id=uuid.UUID(actor_id))
        errors: list[dict[str, str]] = []
        skipped: list[dict[str, str]] = []
        progress = 0
        for done, row in enumerate(rows, start=1):
            outcome = import_title_row(row=row, context=context)
            if outcome.error is not None:
                errors.append(outcome.error)
            elif outcome.skipped is not None:
                skipped.append(outcome.skipped)
            progress = update_progress_if_due(
                job=job, done=done, total=len(rows), last_written=progress
            )
        mark_succeeded(
            job=job,
            result={
                "total": len(rows),
                "succeeded": len(rows) - len(errors) - len(skipped),
                "skipped": len(skipped),
                "failed": len(errors),
                "errors": errors,
                "skipped_rows": skipped,
            },
        )
    except ImportFileError as refusal:
        mark_failed(job=job, error=str(refusal))
    except Exception:
        logger.exception("catalogue import job %s failed", job_id)
        mark_failed(job=job, error=IMPORT_FAILED)


@shared_task(base=TenantAwareTask, bind=True)
def export_titles_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """`POST /book-titles:export`'s job: only copies the requester may read and export.

    Their scope is worked out here, under the key the request was admitted on.
    """
    tenant = uuid.UUID(tenant_id)
    job = claim_queued_job(tenant_id=tenant, job_id=job_id)
    if job is None:
        return
    permission = job_scope_permission(job.payload)
    if permission is None:
        mark_failed(job=job, error=MISSING_SCOPE_PERMISSION)
        return
    try:
        with tenant_atomic(tenant):
            rows = export_rows(
                filters=job.payload["filters"],
                user=User.objects.get(pk=actor_id),
                permission=permission,
            )
        data, mime_type, extension = tabular.render(
            rows, fmt=job.payload["format"], title="Library catalogue"
        )
        file = create_ready_file(
            tenant_id=tenant,
            purpose=uploads.LIBRARY_EXPORT.key,
            original_name=f"library-catalogue.{extension}",
            mime_type=mime_type,
            data=data,
            actor_id=uuid.UUID(actor_id),
        )
        mark_succeeded(job=job, result={"result_file_id": str(file.pk), "rows": len(rows)})
    except Exception:
        logger.exception("catalogue export job %s failed", job_id)
        mark_failed(job=job, error=EXPORT_FAILED)


@shared_task(base=TenantAwareTask, bind=True)
def print_labels_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """`POST /book-copies:labels`'s job. The request already checked each copy."""
    tenant = uuid.UUID(tenant_id)
    job = claim_queued_job(tenant_id=tenant, job_id=job_id)
    if job is None:
        return
    try:
        data, count = render_labels_pdf(
            copy_ids=[uuid.UUID(copy_id) for copy_id in job.payload["copy_ids"]],
            tenant_id=tenant,
        )
        file = create_ready_file(
            tenant_id=tenant,
            purpose=uploads.LIBRARY_EXPORT.key,
            original_name="book-labels.pdf",
            mime_type="application/pdf",
            data=data,
            actor_id=uuid.UUID(actor_id),
        )
        mark_succeeded(job=job, result={"result_file_id": str(file.pk), "count": count})
    except Exception:
        logger.exception("copy label job %s failed", job_id)
        mark_failed(job=job, error=LABELS_FAILED)
