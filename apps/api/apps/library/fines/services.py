"""Business rules for `library_fines`: assess, waive and post to fees (ADR-0045).

Only student loans are fined. Every path locks in the module's order (circulation/services.py):
student, member, loan, fine.
"""

from __future__ import annotations

import datetime
from collections.abc import Iterable
from decimal import Decimal
from functools import partial
from typing import Any, NamedTuple
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import Case, CharField, F, QuerySet, Value, When
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied

from apps.fees_finance.services import FEATURE as FEES_FEATURE
from apps.fees_finance.services import (
    FineKind,
    FineState,
    fine_fee_heads,
    open_fine_invoices,
    raise_fine,
    with_fine_state,
)
from apps.library import notifications
from apps.library.duplicates import violated_constraint
from apps.library.models import (
    FINE_LOAN_TYPE_UNIQUE,
    OPEN_LOAN_STATUSES,
    BookIssue,
    LibraryFine,
    LibraryFineStatus,
    LibraryFineType,
    LibraryMember,
    LoanStatus,
    ShownFineStatus,
)
from apps.library.settings.services import MAX_MONEY, LibrarySettings, library_settings
from apps.student_management.services import lock_student
from core.api.exceptions import Conflict, DomainRuleViolation, ModuleDisabled
from core.tenancy.context import require_current_tenant_id
from core.tenancy.features import is_feature_enabled

#: Identifies the library's charges in finance.
SOURCE_MODULE = "library"

NO_FINE = Decimal("0")

#: The loan status a fine charged by hand needs. An overdue fine is only ever computed.
CHARGEABLE_LOAN = {
    LibraryFineType.DAMAGE.value: LoanStatus.RETURNED,
    LibraryFineType.LOST.value: LoanStatus.LOST,
}

FINANCE_TYPES = {
    LibraryFineType.OVERDUE.value: FineKind.LIBRARY,
    LibraryFineType.LOST.value: FineKind.LIBRARY,
    LibraryFineType.DAMAGE.value: FineKind.DAMAGE,
}

UNSETTLED = (ShownFineStatus.PENDING, ShownFineStatus.POSTED)

WAIVE_POSTED = "This fine is posted to fees and not on an invoice yet. Waive it in Fees instead."
#: The next step for a posted fine, by its finance state.
WAIVE_STEPS = {
    FineState.PENDING.value: WAIVE_POSTED,
    FineState.INVOICED.value: (
        "This fine is on an invoice. Cancel the invoice or add an adjustment in Fees instead."
    ),
    FineState.PAID.value: "This fine is already paid, so there is nothing to waive.",
    FineState.WAIVED.value: "This fine is already waived in Fees.",
}

# The invoice line keeps 255 characters of the reason, fine type included.
REASON_TITLE_LENGTH = 150


def overdue_amount(
    *, due_on: datetime.date, as_of: datetime.date, settings: LibrarySettings
) -> Decimal:
    """The fine for a loan due on `due_on`, counting calendar days after the grace period."""
    chargeable_days = max(0, (as_of - due_on).days - settings.grace_days)
    amount = settings.overdue_rate_per_day * chargeable_days
    cap = settings.overdue_fine_cap
    return min(amount, MAX_MONEY if cap is None else cap)


class OverdueFineSync(NamedTuple):
    #: Each loan's pending fine, by loan. A loan that owes nothing, or whose fine was waived or
    #: posted, is absent.
    pending: dict[UUID, LibraryFine]
    #: Fines created, amended or removed.
    changed: int


@transaction.atomic
def sync_overdue_fines(*, issues: Iterable[BookIssue], as_of: datetime.date) -> OverdueFineSync:
    """Bring the loans' pending overdue fines up to `as_of`, under the current settings.

    A waived or posted fine is never changed or raised again. The caller holds every loan's lock;
    the query count does not depend on the number of loans.
    """
    loans = [issue for issue in issues if issue.library_member.student_id is not None]
    if not loans:
        return OverdueFineSync({}, 0)
    settings = library_settings()
    locked = (
        LibraryFine.objects.alive()
        .select_for_update()
        .filter(book_issue__in=loans, fine_type=LibraryFineType.OVERDUE)
        .order_by("pk")
    )
    fines = {fine.book_issue_id: fine for fine in locked}
    now = timezone.now()
    pending: dict[UUID, LibraryFine] = {}
    raised: list[LibraryFine] = []
    amended: list[LibraryFine] = []
    removed: list[LibraryFine] = []
    for loan in loans:
        amount = overdue_amount(due_on=loan.due_on, as_of=as_of, settings=settings)
        fine = fines.get(loan.pk)
        if fine is not None and fine.status != LibraryFineStatus.PENDING:
            continue
        if amount <= NO_FINE:
            if fine is not None:
                fine.deleted_at = fine.updated_at = now
                removed.append(fine)
            continue
        if fine is None:
            fine = _build_fine(loan, fine_type=LibraryFineType.OVERDUE, amount=amount)
            raised.append(fine)
        elif fine.amount != amount:
            fine.amount, fine.updated_at = amount, now
            amended.append(fine)
        pending[loan.pk] = fine
    LibraryFine.objects.bulk_create(raised)
    LibraryFine.objects.bulk_update(amended, ["amount", "updated_at"])
    LibraryFine.objects.bulk_update(removed, ["deleted_at", "updated_at"])
    return OverdueFineSync(pending, len(raised) + len(amended) + len(removed))


def sync_overdue_fine(*, issue: BookIssue, as_of: datetime.date) -> LibraryFine | None:
    """`sync_overdue_fines` for one loan: its pending fine, or None."""
    return sync_overdue_fines(issues=[issue], as_of=as_of).pending.get(issue.pk)


def draft_damage_fine(*, issue: BookIssue, actor_id: UUID) -> LibraryFine | None:
    """An unpriced fine for a librarian to price; none on a staff loan."""
    if issue.library_member.student_id is None:
        return None
    return _create_fine(
        issue, fine_type=LibraryFineType.DAMAGE, amount=NO_FINE, created_by=actor_id
    )


def draft_lost_fine(*, issue: BookIssue, actor_id: UUID) -> LibraryFine | None:
    """A fine at the copy's purchase price, unpriced when that is unknown; none for staff."""
    if issue.library_member.student_id is None:
        return None
    price = issue.book_copy.purchase_price
    return _create_fine(
        issue,
        fine_type=LibraryFineType.LOST,
        amount=NO_FINE if price is None else price,
        created_by=actor_id,
    )


def _create_fine(
    issue: BookIssue,
    *,
    fine_type: str,
    amount: Decimal,
    assessed_by_id: UUID | None = None,
    created_by: UUID | None = None,
) -> LibraryFine:
    fine = _build_fine(
        issue,
        fine_type=fine_type,
        amount=amount,
        assessed_by_id=assessed_by_id,
        created_by=created_by,
    )
    fine.save(force_insert=True)
    return fine


def _build_fine(
    issue: BookIssue,
    *,
    fine_type: str,
    amount: Decimal,
    assessed_by_id: UUID | None = None,
    created_by: UUID | None = None,
) -> LibraryFine:
    return LibraryFine(
        tenant_id=issue.tenant_id,
        book_issue=issue,
        library_member_id=issue.library_member_id,
        fine_type=fine_type,
        amount=amount,
        assessed_by_id=assessed_by_id,
        created_by=created_by,
        updated_by=created_by,
    )


def _lock_fine(fine_id: UUID) -> LibraryFine:
    """The live fine with its loan and own row locked in that order."""
    seen = LibraryFine.objects.alive().filter(pk=fine_id).first()
    if seen is None:
        raise NotFound()
    loan = BookIssue.objects.select_for_update().get(pk=seen.book_issue_id)
    fine = LibraryFine.objects.alive().select_for_update().filter(pk=fine_id).first()
    if fine is None:
        raise NotFound()
    fine.book_issue = loan
    return fine


def _refuse_unless_pending(fine: LibraryFine) -> None:
    if fine.status != LibraryFineStatus.PENDING:
        raise Conflict(f"This fine is already {fine.status}. Reload to see it.")


def _refuse_while_accruing(fine: LibraryFine) -> None:
    if fine.fine_type == LibraryFineType.OVERDUE and fine.book_issue.status in OPEN_LOAN_STATUSES:
        raise Conflict(
            "This fine is not final yet. Wait until the book is returned or marked lost."
        )


@transaction.atomic
def assess_fine(*, issue_id: UUID, fine_type: str, amount: Decimal, actor_id: UUID) -> LibraryFine:
    """Charge a student for a damaged or lost book. The actor becomes the fine's assessor."""
    needed = CHARGEABLE_LOAN.get(fine_type)
    if needed is None:
        raise DomainRuleViolation({"fine_type": "Overdue fines are calculated, never added."})
    seen = BookIssue.objects.alive().select_related("library_member").filter(pk=issue_id).first()
    if seen is None:
        raise NotFound()
    if seen.library_member.student_id is None:
        raise DomainRuleViolation({"book_issue_id": "Staff loans are never fined."})
    if lock_student(seen.library_member.student_id) is None:
        raise DomainRuleViolation({"book_issue_id": "This student's record is deleted."})
    LibraryMember.objects.select_for_update().get(pk=seen.library_member_id)
    loan = BookIssue.objects.select_for_update().get(pk=issue_id)
    if loan.status != needed:
        raise DomainRuleViolation(
            {"fine_type": f"A {fine_type} fine needs a {needed} loan; this one is {loan.status}."}
        )
    try:
        with transaction.atomic():
            return _create_fine(
                loan,
                fine_type=fine_type,
                amount=amount,
                assessed_by_id=actor_id,
                created_by=actor_id,
            )
    except IntegrityError as error:
        if violated_constraint(error) != FINE_LOAN_TYPE_UNIQUE:
            raise
        raise Conflict(f"This loan already has a {fine_type} fine.") from error


@transaction.atomic
def update_fine_amount(*, fine_id: UUID, amount: Decimal, actor_id: UUID) -> LibraryFine:
    """Reprice a pending fine. The actor becomes its assessor."""
    fine = _lock_fine(fine_id)
    _refuse_unless_pending(fine)
    _refuse_while_accruing(fine)
    fine.amount = amount
    fine.assessed_by_id = actor_id
    fine.updated_by = actor_id
    fine.save(update_fields=["amount", "assessed_by", "updated_by", "updated_at"])
    return fine


@transaction.atomic
def waive_fine(*, fine_id: UUID, reason: str, actor_id: UUID) -> LibraryFine:
    """Forgive a pending fine, an overdue one only once its loan has ended.

    Whoever set its amount may not waive it.
    """
    fine = _lock_fine(fine_id)
    if fine.status == LibraryFineStatus.POSTED:
        state = (
            with_fine_state(LibraryFine.objects.filter(pk=fine.pk), fine_ref="posted_fine_id")
            .values_list("finance_state", flat=True)
            .get()
        )
        raise Conflict(WAIVE_STEPS.get(state, WAIVE_POSTED))
    _refuse_unless_pending(fine)
    if fine.assessed_by_id == actor_id:
        raise PermissionDenied("You set this fine's amount, so someone else must waive it.")
    _refuse_while_accruing(fine)
    fine.status = LibraryFineStatus.WAIVED
    fine.waived_by_id = actor_id
    fine.waived_reason = reason
    fine.updated_by = actor_id
    fine.save(update_fields=["status", "waived_by", "waived_reason", "updated_by", "updated_at"])
    return fine


def _fine_head_id() -> UUID:
    head_id = library_settings().fine_fee_head_id
    if head_id is None:
        raise DomainRuleViolation(
            {"fine_fee_head_id": "Choose a fee head for fines in the library settings first."}
        )
    if head_id not in {head.id for head in fine_fee_heads()}:
        raise DomainRuleViolation(
            {
                "fine_fee_head_id": (
                    "The fee head for fines is no longer an active fine head. "
                    "Choose another in the library settings."
                )
            }
        )
    return head_id


@transaction.atomic
def post_fine(*, fine_id: UUID, actor_id: UUID) -> LibraryFine:
    """Hand a pending fine to finance, which bills it on the student's next invoice."""
    if not is_feature_enabled(FEES_FEATURE, tenant_id=require_current_tenant_id()):
        raise ModuleDisabled("Turn on Fees & Finance to post library fines.")
    seen = LibraryFine.objects.alive().select_related("library_member").filter(pk=fine_id).first()
    if seen is None:
        raise NotFound()
    # First: finance's insert needs the student row, which a withdrawal locks before the member.
    student_id = seen.library_member.student_id
    student = None if student_id is None else lock_student(student_id)
    fine = _lock_fine(fine_id)
    _refuse_unless_pending(fine)
    if student is None:
        raise DomainRuleViolation({"non_field": "This student's record is deleted."})
    _refuse_while_accruing(fine)
    if fine.amount <= NO_FINE:
        raise DomainRuleViolation({"amount": "Set an amount before posting this fine."})

    copy = fine.book_issue.book_copy
    title = notifications.shortened(copy.book_title.title, REASON_TITLE_LENGTH)
    fine.posted_fine = raise_fine(
        student_id=student.pk,
        fee_head_id=_fine_head_id(),
        fine_type=FINANCE_TYPES[fine.fine_type],
        amount=fine.amount,
        reason=f"{fine.get_fine_type_display()} library book: {title} ({copy.accession_no})",
        source_module=SOURCE_MODULE,
        source_reference=fine.pk,
        actor_id=actor_id,
    )
    fine.status = LibraryFineStatus.POSTED
    fine.updated_by = actor_id
    fine.save(update_fields=["posted_fine", "status", "updated_by", "updated_at"])
    # Robust: a notice that fails is logged, and the posted fine is still reported as posted.
    transaction.on_commit(
        partial(notifications.notify_fine_posted, tenant_id=fine.tenant_id, fine_id=fine.pk),
        robust=True,
    )
    return fine


def with_shown_status(queryset: QuerySet[LibraryFine]) -> QuerySet[Any]:
    """Annotate `shown_status`, a `ShownFineStatus`: the stored status, and whether finance has
    since settled a posted fine. The API, the list filter and the totals all read it."""
    posted = LibraryFineStatus.POSTED
    return with_fine_state(queryset, fine_ref="posted_fine_id").annotate(
        shown_status=Case(
            When(status=posted, finance_state=FineState.PAID, then=Value(ShownFineStatus.PAID)),
            When(
                status=posted,
                finance_state=FineState.WAIVED,
                then=Value(ShownFineStatus.WAIVED),
            ),
            default=F("status"),
            output_field=CharField(),
        )
    )


def _unsettled(**member: UUID) -> QuerySet[LibraryFine]:
    fines = LibraryFine.objects.alive().filter(**member)
    return with_shown_status(fines).filter(shown_status__in=UNSETTLED)


def _invoice_note(posted_fine_ids: Iterable[UUID | None]) -> str:
    """Why paying only the fine is not enough, with each open invoice's balance; "" for none."""
    ids = [fine_id for fine_id in posted_fine_ids if fine_id is not None]
    invoices = {
        invoice.invoice_no: invoice.balance_due for invoice in open_fine_invoices(ids).values()
    }
    if not invoices:
        return ""
    listed = ", ".join(f"{number} (balance {due})" for number, due in sorted(invoices.items()))
    return f"Fines on invoice {listed} stay unpaid until the whole invoice is paid"


def fine_blocker(member: LibraryMember) -> str | None:
    """Why unpaid fines stop this member borrowing; None when they do not."""
    threshold = library_settings().blocking_threshold
    if threshold is None:
        return None
    fines = list(_unsettled(library_member_id=member.pk).values_list("amount", "posted_fine_id"))
    total = sum((amount for amount, _ in fines), start=NO_FINE)
    if total < threshold:
        return None
    message = f"Unpaid library fines of {total} have reached this school's limit of {threshold}."
    note = _invoice_note(posted for _, posted in fines)
    return f"{message} {note}." if note else message


def unsettled_fines_phrase(student_id: UUID) -> str | None:
    """A leaving student's unsettled fines as one phrase; None when there are none."""
    fines = list(
        _unsettled(library_member__student_id=student_id).values_list("amount", "posted_fine_id")
    )
    if not fines:
        return None
    noun = "fine" if len(fines) == 1 else "fines"
    total = sum((amount for amount, _ in fines), start=NO_FINE)
    parts = [f"{len(fines)} library {noun} not settled", f"{total} in total"]
    unpriced = sum(1 for amount, _ in fines if amount <= NO_FINE)
    if unpriced:
        parts.append(f"{unpriced} not priced yet")
    phrase = ", ".join(parts)
    note = _invoice_note(posted for _, posted in fines)
    return f"{phrase}. {note}" if note else phrase
