"""One billing period's bank vouchers, issued and printed in one job (ADR-0086).

Each invoice is settled on its own: locked, decided and committed before the next, so one bad
invoice does not stop the rest and a run that dies keeps the vouchers it issued. A second run
prints those again instead of issuing more.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from collections.abc import Collection
from dataclasses import asdict, dataclass, field, fields
from enum import StrEnum
from typing import TYPE_CHECKING, Any

from django.db import DatabaseError
from django.db.models import Count, F, Max, Q, QuerySet
from django.utils import timezone

from apps.fees_finance import documents, services
from apps.fees_finance.models import FeeInvoice, FeeVoucher, InvoiceStatus, VoucherStatus
from apps.fees_finance.uploads import VOUCHER_RUN
from core.api.exceptions import DomainRuleViolation
from core.audit.services import record_system_audit
from core.files.services import create_ready_file
from core.jobs.services import mark_failed, mark_succeeded, update_progress_if_due
from core.money import ZERO
from core.rbac.models import User
from core.rbac.permissions import effective_permission_keys, scope_queryset
from core.tenancy.context import tenant_atomic
from core.tenancy.features import is_feature_enabled
from core.tenancy.models import Tenant

if TYPE_CHECKING:
    from core.jobs.models import BackgroundJob
    from core.rbac.permissions import SignedInUser

logger = logging.getLogger(__name__)

VOUCHER_RUN_JOB = "fees.voucher-run"
COLLECT_KEY = "fees.payment.collect"
#: The job payload's impersonating operator (ADR-0037).
OPERATOR_KEY = "impersonated_by"

#: 500 A4 slips render in about 10 seconds and 370 MB (measured, see the plan).
VOUCHER_RUN_MAX = 500
MAX_NAMED_SKIPS = 50

NOTHING_TO_COLLECT = "None of these invoices has a balance to collect."
OVER_THE_LIMIT = "This covers {count} invoices and one run prints at most {limit}. {advice}"
CHOOSE_FEWER = "Choose a class or a section."

REQUESTER_GONE = "The person who asked for these vouchers can no longer sign in."
REQUESTER_NOT_ALLOWED = "The person who asked for these vouchers may no longer issue them."
MODULE_OFF = "The fees module is turned off."
RUN_FAILED = "The vouchers could not be printed. Try again."
RUN_STOPPED = (
    "This stopped before the file was made. The vouchers already issued are kept: run it again to "
    "print them all."
)

#: Section id after its name: two campuses can each have an "A", and their slips stay apart.
PRINT_ORDER = (
    "student_enrollment__school_class__level",
    "student_enrollment__section__name",
    "student_enrollment__section_id",
    "student__last_name",
    "student__first_name",
    "invoice_no",
)


class SkipReason(StrEnum):
    OPEN_FOR_ANOTHER_AMOUNT = "open_for_another_amount"
    SETTLED = "settled"
    CANCELED = "canceled"
    CLOSED_BEFORE_PRINTING = "closed_before_printing"
    COULD_NOT_ISSUE = "could_not_issue"


class RunRefused(Exception):
    """The run may not start; `message` is stored on the job."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


@dataclass(frozen=True)
class RunRequest:
    """What to print."""

    academic_session_id: uuid.UUID
    provider: str
    #: One of these two: a billing period, or every charge-only invoice.
    period_label: str | None = None
    charges_only: bool = False
    class_id: uuid.UUID | None = None
    section_id: uuid.UUID | None = None
    validity_days: int | None = None

    def to_payload(self) -> dict[str, Any]:
        return {
            name: str(value) if isinstance(value, uuid.UUID) else value
            for name, value in asdict(self).items()
        }

    @classmethod
    def from_payload(cls, payload: dict[str, Any]) -> RunRequest:
        ids = ("academic_session_id", "class_id", "section_id")
        values: dict[str, Any] = {
            spec.name: uuid.UUID(payload[spec.name])
            if spec.name in ids and payload[spec.name]
            else payload[spec.name]
            for spec in fields(cls)
            # A job queued by an older release has no value for a newer field.
            if spec.name in payload
        }
        return cls(**values)


@dataclass(frozen=True)
class InvoiceRef:
    pk: uuid.UUID
    invoice_no: str


@dataclass(frozen=True)
class Slip:
    """A voucher to print: one this run issued, or an open one printed again."""

    voucher_id: uuid.UUID
    consumer_number: str
    is_new: bool


@dataclass(frozen=True)
class Skip:
    reason: SkipReason
    consumer_number: str | None = None


@dataclass
class RunOutcome:
    """What the run has done so far, readable after it breaks. Never holds a name."""

    slips: list[tuple[InvoiceRef, Slip]] = field(default_factory=list)
    skips: list[tuple[InvoiceRef, Skip]] = field(default_factory=list)

    @property
    def has_started(self) -> bool:
        return bool(self.slips or self.skips)

    @property
    def issued(self) -> int:
        return sum(slip.is_new for _, slip in self.slips)

    def add(self, invoice: InvoiceRef, decision: Slip | Skip) -> None:
        if isinstance(decision, Slip):
            self.slips.append((invoice, decision))
        else:
            self.skips.append((invoice, decision))

    def keep_only(self, voucher_ids: Collection[uuid.UUID]) -> None:
        """Count the slips of every other voucher as skipped: they closed before printing."""
        chosen, self.slips = self.slips, []
        for invoice, slip in chosen:
            is_open = slip.voucher_id in voucher_ids
            closed = Skip(SkipReason.CLOSED_BEFORE_PRINTING, slip.consumer_number)
            self.add(invoice, slip if is_open else closed)

    def result(self, *, file_id: uuid.UUID | None = None) -> dict[str, Any]:
        return {
            "result_file_id": str(file_id) if file_id else None,
            "issued": self.issued,
            "reprinted": len(self.slips) - self.issued,
            "skipped": len(self.skips),
            "skipped_invoices": [
                {
                    "invoice_id": str(invoice.pk),
                    "invoice_no": invoice.invoice_no,
                    "reason": skip.reason.value,
                    "consumer_number": skip.consumer_number,
                }
                for invoice, skip in self.skips[:MAX_NAMED_SKIPS]
            ],
        }


# --------------------------------------------------------------------------- #
# Which invoices
# --------------------------------------------------------------------------- #


def collectable_invoices(user: SignedInUser) -> QuerySet[FeeInvoice]:
    """The invoices ``user`` may both read and collect for, by the student's campus today."""
    return scope_queryset(
        services.visible_invoices(user),
        user,
        permission=COLLECT_KEY,
        campus_field=services.INVOICE_CAMPUS_FIELD,
    )


def _owed_in_session(user: SignedInUser, academic_session_id: uuid.UUID) -> QuerySet[FeeInvoice]:
    invoices = collectable_invoices(user).filter(academic_session_id=academic_session_id)
    return services.outstanding_invoices(invoices).exclude(status=InvoiceStatus.DRAFT)


def covered_invoices(user: SignedInUser, run: RunRequest) -> QuerySet[FeeInvoice]:
    """The run's invoices. Class is the one billed; section is the enrolment's current one."""
    asked = Q(period_label=run.period_label)
    if run.charges_only:
        asked = services.charge_only_invoices()
    invoices = _owed_in_session(user, run.academic_session_id).filter(asked)
    if run.class_id:
        invoices = invoices.filter(student_enrollment__school_class_id=run.class_id)
    if run.section_id:
        invoices = invoices.filter(student_enrollment__section_id=run.section_id)
    return invoices


def run_periods(user: SignedInUser, academic_session_id: uuid.UUID) -> list[dict[str, Any]]:
    """What a run can be asked for, newest first, each with its invoice count.

    The charge-only invoices are one row: each has a label of its own, so by label they would be
    one row, and one run, per invoice.
    """
    owed = _owed_in_session(user, academic_session_id)
    charge_only = services.charge_only_invoices()
    periods = (
        owed.filter(period_label__gt="")
        .exclude(charge_only)
        .values("period_label")
        .annotate(invoice_count=Count("pk"), latest=Max("issue_date"))
        .order_by("-latest", "period_label")
    )
    rows: list[dict[str, Any]] = [{**row, "charges_only": False} for row in periods]
    charges = owed.filter(charge_only).aggregate(
        invoice_count=Count("pk"), latest=Max("issue_date")
    )
    if charges["invoice_count"]:
        rows.append({**charges, "period_label": None, "charges_only": True})
        rows.sort(key=lambda row: row["latest"], reverse=True)
    return rows


def assert_run_fits(user: SignedInUser, run: RunRequest) -> None:
    count = covered_invoices(user, run).count()
    if count == 0:
        raise DomainRuleViolation({"period_label": NOTHING_TO_COLLECT})
    if count > VOUCHER_RUN_MAX:
        raise DomainRuleViolation(
            {"class_id": _over_the_limit(count)},
            meta={"invoice_count": count, "invoice_limit": VOUCHER_RUN_MAX},
        )


def _over_the_limit(count: int) -> str:
    return OVER_THE_LIMIT.format(count=count, limit=VOUCHER_RUN_MAX, advice=CHOOSE_FEWER)


# --------------------------------------------------------------------------- #
# The job
# --------------------------------------------------------------------------- #


def run_job(job: BackgroundJob, *, actor_id: uuid.UUID) -> None:
    """Issue, print and finish ``job``. A failure keeps the counts of what was already done."""
    outcome = RunOutcome()
    try:
        file_id = _print_run(job, outcome, actor_id=actor_id)
    except RunRefused as refusal:
        mark_failed(job=job, error=refusal.message)
        return
    except Exception as exc:  # The soft time limit lands here too.
        # No message or traceback: a database error can quote the row's values.
        logger.exception("voucher run %s failed: %s", job.pk, type(exc).__name__, exc_info=False)
        _audit_run(job, outcome, actor_id=actor_id)
        mark_failed(
            job=job,
            error=RUN_STOPPED if outcome.issued else RUN_FAILED,
            result=outcome.result() if outcome.has_started else None,
        )
        return
    _audit_run(job, outcome, actor_id=actor_id)
    mark_succeeded(job=job, result=outcome.result(file_id=file_id))


def _print_run(job: BackgroundJob, outcome: RunOutcome, *, actor_id: uuid.UUID) -> uuid.UUID | None:
    """The printed file's id, or None when no voucher was left to print."""
    run = RunRequest.from_payload(job.payload)
    today = timezone.localdate()  # the clock `issue_voucher` and the expiry sweep read
    invoices = _run_invoices(job, run, actor_id=actor_id)
    last_progress = 0
    for done, invoice in enumerate(invoices, start=1):
        outcome.add(invoice, _settle(job, run, invoice, today=today, actor_id=actor_id))
        # Issuing is counted as half the work; the render has no steps to report.
        last_progress = update_progress_if_due(
            job=job, done=done, total=len(invoices) * 2, last_written=last_progress
        )

    with tenant_atomic(job.tenant_id):
        vouchers = _still_open([slip.voucher_id for _, slip in outcome.slips])
        school_name = Tenant.objects.get(pk=job.tenant_id).name
    outcome.keep_only({voucher.pk for voucher in vouchers})
    if not vouchers:
        return None
    # Outside a transaction: a render takes seconds and must hold no lock or connection.
    data = documents.render_voucher_run(vouchers=vouchers, school_name=school_name)
    file = create_ready_file(
        tenant_id=job.tenant_id,
        purpose=VOUCHER_RUN.key,
        original_name="fee-vouchers.pdf",
        mime_type="application/pdf",
        data=data,
        actor_id=actor_id,
    )
    return file.pk


def _run_invoices(job: BackgroundJob, run: RunRequest, *, actor_id: uuid.UUID) -> list[InvoiceRef]:
    """The run's invoices in print order, as the requester may reach them now."""
    with tenant_atomic(job.tenant_id):
        user = _requester(job.tenant_id, actor_id)
        found = covered_invoices(user, run).order_by(*PRINT_ORDER).values_list("pk", "invoice_no")
        invoices = [InvoiceRef(*row) for row in found]
    if len(invoices) > VOUCHER_RUN_MAX:
        raise RunRefused(_over_the_limit(len(invoices)))
    return invoices


def _requester(tenant_id: uuid.UUID, actor_id: uuid.UUID) -> User:
    """The person who asked, if they may still sign in and still hold both keys."""
    user = User.objects.filter(
        pk=actor_id, tenant_id=tenant_id, is_active=True, deleted_at__isnull=True
    ).first()
    if user is None:
        raise RunRefused(REQUESTER_GONE)
    if not is_feature_enabled(services.FEATURE, tenant_id=tenant_id):
        raise RunRefused(MODULE_OFF)
    if not {COLLECT_KEY, services.INVOICE_VIEW_KEY} <= set(effective_permission_keys(user)):
        raise RunRefused(REQUESTER_NOT_ALLOWED)
    return user


def _settle(
    job: BackgroundJob,
    run: RunRequest,
    invoice: InvoiceRef,
    *,
    today: datetime.date,
    actor_id: uuid.UUID,
) -> Slip | Skip:
    """One invoice's voucher in its own transaction; a database error skips that invoice only."""
    try:
        with tenant_atomic(job.tenant_id):
            return _choose_voucher(job, run, invoice, today=today, actor_id=actor_id)
    except DatabaseError as exc:
        logger.exception(
            "voucher run %s: invoice %s failed: %s",
            job.pk,
            invoice.pk,
            type(exc).__name__,
            exc_info=False,
        )
        return Skip(SkipReason.COULD_NOT_ISSUE)


def _choose_voucher(
    job: BackgroundJob,
    run: RunRequest,
    ref: InvoiceRef,
    *,
    today: datetime.date,
    actor_id: uuid.UUID,
) -> Slip | Skip:
    """ADR-0086's table: issue, print again, or skip."""
    # Locked before the vouchers are read, so of two runs the second sees what the first issued.
    invoice = FeeInvoice.objects.select_for_update().get(pk=ref.pk)
    if invoice.status == InvoiceStatus.CANCELED:
        return Skip(SkipReason.CANCELED)
    if invoice.balance_due <= ZERO:
        return Skip(SkipReason.SETTLED)

    issued = FeeVoucher.objects.alive().filter(
        fee_invoice=invoice, provider=run.provider, status=VoucherStatus.ISSUED
    )
    services.expire_lapsed_vouchers(issued, today=today)
    in_date = list(issued.order_by("-created_at"))
    for voucher in in_date:
        if voucher.amount != invoice.balance_due:
            return Skip(SkipReason.OPEN_FOR_ANOTHER_AMOUNT, voucher.consumer_number)
    if in_date:
        newest = in_date[0]
        return Slip(newest.pk, newest.consumer_number, is_new=False)

    voucher = services.issue_voucher(
        invoice=invoice,
        provider=run.provider,
        actor_id=actor_id,
        tenant_id=job.tenant_id,
        validity_days=run.validity_days,
    )
    record_system_audit(
        job.tenant_id,
        "issue",
        voucher,
        context={"amount": str(voucher.amount), "job_id": str(job.pk)},
        actor_id=actor_id,
        impersonated_by=_operator(job),
    )
    return Slip(voucher.pk, voucher.consumer_number, is_new=True)


def _still_open(voucher_ids: list[uuid.UUID]) -> list[FeeVoucher]:
    """The chosen vouchers a bank would still take, in print order, read in one query."""
    return list(
        FeeVoucher.objects.alive()
        .filter(pk__in=voucher_ids, status=VoucherStatus.ISSUED)
        # Canceling an invoice leaves its voucher `issued`.
        .exclude(fee_invoice__status=InvoiceStatus.CANCELED)
        # A part payment also leaves it `issued`, now for more than the family owes.
        .filter(amount=F("fee_invoice__balance_due"))
        .select_related(
            "student",
            "fee_invoice__student_enrollment__school_class",
            "fee_invoice__student_enrollment__section",
        )
        .order_by(*(f"fee_invoice__{name}" for name in PRINT_ORDER))
    )


def _audit_run(job: BackgroundJob, outcome: RunOutcome, *, actor_id: uuid.UUID) -> None:
    """Counts and ids only: a one-off invoice's title, the run's period, can be about a child."""
    result = outcome.result()
    context = {
        name: job.payload[name]
        for name in ("academic_session_id", "provider", "class_id", "section_id")
    }
    context["charges_only"] = job.payload.get("charges_only", False)
    context.update({name: result[name] for name in ("issued", "reprinted", "skipped")})
    with tenant_atomic(job.tenant_id):
        record_system_audit(
            job.tenant_id,
            "issue",
            job,
            context=context,
            actor_id=actor_id,
            impersonated_by=_operator(job),
        )


def _operator(job: BackgroundJob) -> uuid.UUID | None:
    """The operator who was impersonating the requester; no impersonation is bound in a worker."""
    operator_id = job.payload.get(OPERATOR_KEY)
    return uuid.UUID(operator_id) if operator_id else None
