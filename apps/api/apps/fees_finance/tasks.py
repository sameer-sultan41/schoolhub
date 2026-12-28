"""Background work for the fees-finance module.

Two shapes, both established by `attendance` and `examinations`:

* **A 202 + job endpoint's worker.** `generate_invoices_task` runs a billing run
  and records its outcome on the job row. It **never re-raises** —
  `mark_failed(job=job, error=...)` is the only place a caller polling
  `GET /jobs/{id}` can learn it failed, so a propagated exception would leave
  the job stuck at `running` forever.
* **A nightly per-tenant sweep.** `send_fee_reminders` walks tenants through
  `for_each_tenant` rather than issuing one cross-tenant query: under RLS an
  unbound read does not raise, it silently matches zero rows, so the sweep shape
  is what makes it do anything at all.

Notifications go out **one `notify()` call per invoice, grouped by student** —
not one call for a whole run's recipient list. `notify()` renders its template
body once from the single context it is given and persists that identical body
to every recipient in the call, so a batch that shared one call across many
families would render one family's child and invoice number into every other
family's notice. Per-invoice is still bulk relative to guardians: `notify()`'s
own two bulk writes cover every guardian linked to that one student in a single
pair of round trips, so the cost scales with invoices billed, not with total
guardians reached.
"""

from __future__ import annotations

import datetime
import logging
import uuid

from celery import shared_task

from apps.fees_finance import notifications
from apps.fees_finance.models import FeeInvoice, InvoiceStatus
from core.jobs.models import BackgroundJob
from core.jobs.services import mark_failed, mark_running, mark_succeeded
from core.money import ZERO
from core.tenancy.maintenance import for_each_tenant, operational_tenant_ids
from core.tenancy.tasks import TenantAwareTask

logger = logging.getLogger(__name__)

#: How far ahead of a due date the reminder sweep looks. §12 says "T-7/T-1,
#: configurable"; these are the defaults, and a tenant overrides them through
#: `TenantSettings.finance["reminder_days"]`.
DEFAULT_REMINDER_DAYS = (7, 1)

#: Invoice statuses that still owe money. `draft` is excluded on purpose — a
#: draft has not been given to a parent, so reminding them about it would be
#: the first they had heard of the charge.
OUTSTANDING_STATUSES = (
    InvoiceStatus.ISSUED,
    InvoiceStatus.PARTIALLY_PAID,
    InvoiceStatus.OVERDUE,
)

#: One voucher run: 500 issues and a render that took 10 seconds on its own, with room for a
#: worker sharing one CPU between four jobs. The soft limit leaves a minute to record the end.
VOUCHER_RUN_TIME_LIMIT_SECONDS = 600
VOUCHER_RUN_SOFT_TIME_LIMIT_SECONDS = VOUCHER_RUN_TIME_LIMIT_SECONDS - 60


@shared_task(base=TenantAwareTask, bind=True)
def generate_invoices_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """§16's `POST /fee-invoices:generate` — the whole run, off the request path.

    A term's billing for a 2000-student school is not work an accountant should
    watch a spinner for, and §7.1 makes generation a background job for exactly
    that reason.
    """
    from apps.fees_finance import services
    from apps.fees_finance.models import FeeStructure
    from apps.school_organization.models import Term
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(uuid.UUID(tenant_id)):
        job = BackgroundJob.objects.get(pk=job_id)
    mark_running(job=job)

    try:
        with tenant_atomic(uuid.UUID(tenant_id)):
            payload = job.payload
            structure = FeeStructure.objects.select_related("academic_session").get(
                pk=payload["fee_structure_id"]
            )
            term = Term.objects.get(pk=payload["term_id"]) if payload.get("term_id") else None
            result = services.generate_invoices(
                structure=structure,
                period_start=(
                    datetime.date.fromisoformat(payload["period_start"])
                    if payload.get("period_start")
                    else None
                ),
                term=term,
                actor_id=uuid.UUID(actor_id),
                tenant_id=uuid.UUID(tenant_id),
            )
        _notify_issued(
            tenant_id=uuid.UUID(tenant_id), invoice_ids=[r["invoice_id"] for r in result["rows"]]
        )
        mark_succeeded(job=job, result=result)
    except Exception as exc:  # noqa: BLE001 — see the module docstring.
        mark_failed(job=job, error=str(exc))


def _recipients_for(invoices: list[FeeInvoice]) -> tuple[list, dict]:
    """Guardians with live portal access, plus each invoice's context.

    The portal gate matches `Student.filter_owned_by_user`: a guardian whose
    access was revoked stops receiving fee notices, not just fee reads. Two
    queries for the whole batch — one for the links, one for the students.
    """
    from apps.student_management.models import StudentGuardian
    from core.notifications.services import Recipient

    student_ids = {invoice.student_id for invoice in invoices}
    links = (
        StudentGuardian.objects.alive()
        .filter(student_id__in=student_ids, has_portal_access=True)
        .select_related("guardian")
    )

    users_by_student: dict = {}
    for link in links:
        user_id = getattr(link.guardian, "user_id", None)
        if user_id:
            users_by_student.setdefault(link.student_id, []).append(user_id)

    recipients = []
    for invoice in invoices:
        for user_id in users_by_student.get(invoice.student_id, []):
            recipients.append(Recipient(user_id=user_id))
    return recipients, users_by_student


def _notify_issued(*, tenant_id: uuid.UUID, invoice_ids: list[str]) -> int:
    """§12's `fees.invoice-issued` — one `notify()` call per invoice.

    **Not one call for the whole run.** `notify()` renders its template body
    exactly once from the single `context` it is given, then persists that
    identical body to every recipient in the call — it has no notion of
    per-recipient variables. A batch of thirty invoices sharing one call and
    one context (built from the first invoice) meant twenty-nine of thirty
    families received a notice naming a different family's child, invoice
    number and amount: the fan-out this file's own module docstring warns
    against, reintroduced at the wrong granularity. An invoice-issued notice is
    inherently per-family content, unlike a genuinely shared announcement (a
    published timetable), so it cannot share a rendering the way that can.

    Grouped by student, not by recipient: a family with two guardians linked to
    one child still gets one `notify()` call covering both, which is what keeps
    the write cost proportional to invoices billed rather than to guardians
    reached.
    """
    from core.notifications.services import Recipient, notify
    from core.tenancy.context import tenant_atomic
    from core.tenancy.models import Tenant

    if not invoice_ids:
        return 0

    notified = 0
    with tenant_atomic(tenant_id):
        invoices = list(FeeInvoice.objects.filter(pk__in=invoice_ids).select_related("student"))
        if not invoices:
            return 0
        _, users_by_student = _recipients_for(invoices)
        school = Tenant.objects.get(pk=tenant_id)

        for invoice in invoices:
            recipients = [
                Recipient(user_id=user_id)
                for user_id in users_by_student.get(invoice.student_id, [])
            ]
            if not recipients:
                continue
            notify(
                notifications.INVOICE_ISSUED,
                tenant_id=tenant_id,
                recipients=recipients,
                context={
                    "school.name": school.name,
                    "student.first_name": invoice.student.first_name,
                    "invoice_no": invoice.invoice_no,
                    "amount": str(invoice.balance_due),
                    "due_date": invoice.due_date.isoformat(),
                    "period": invoice.period_label or invoice.issue_date.strftime("%Y-%m"),
                },
                source_type="fee_invoice",
                source_id=invoice.pk,
            )
            notified += len(recipients)
    return notified


@shared_task
def send_fee_reminders() -> dict[str, int]:
    """Nightly, tenant by tenant. §12's due reminder and overdue notice.

    Through `for_each_tenant` rather than one cross-tenant query: under RLS an
    unbound write does not raise, it silently matches zero rows, so the sweep
    shape is what makes this do anything at all. It also supplies each tenant's
    transaction and keeps one tenant's bad data from aborting the rest.

    A suspended school is skipped, the move to `overdue` included: its families cannot sign in
    to pay. The first run after it is reinstated marks and announces what is overdue by then.
    """
    return for_each_tenant(
        remind_tenant_invoices, job="fees-reminders", tenant_ids=operational_tenant_ids()
    )


def remind_tenant_invoices(tenant_id: uuid.UUID) -> int:
    """One tenant's reminders and overdue transitions. Returns rows acted on.

    Called inside `tenant_atomic` by `for_each_tenant`, so it opens no
    transaction of its own — `SET LOCAL` is already bound and a nested atomic
    would only add a savepoint.

    The overdue notice fires **on the change of status**, not on the current
    one. Alerting on current status is the bug attendance's review found: a
    retried sweep re-sent every guardian the same message. Here the `UPDATE` to
    `overdue` and the notification sit in the same transaction, and only
    invoices that actually moved are notified.
    """
    from django.utils import timezone

    from core.notifications.services import notify
    from core.tenancy.models import Tenant

    tenant = Tenant.objects.get(pk=tenant_id)
    today = timezone.localdate()
    acted = 0

    for offset in _reminder_days(tenant):
        target = today + datetime.timedelta(days=offset)
        due_soon = list(
            FeeInvoice.objects.filter(
                due_date=target, status__in=OUTSTANDING_STATUSES, balance_due__gt=ZERO
            ).select_related("student")
        )
        if _send_batch(
            tenant=tenant, invoices=due_soon, event=notifications.DUE_REMINDER, notify=notify
        ):
            acted += len(due_soon)

    newly_overdue = list(
        FeeInvoice.objects.filter(
            due_date__lt=today,
            status__in=(InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID),
            balance_due__gt=ZERO,
        ).select_related("student")
    )
    if newly_overdue:
        FeeInvoice.objects.filter(pk__in=[i.pk for i in newly_overdue]).update(
            status=InvoiceStatus.OVERDUE, updated_at=timezone.now()
        )
        _send_batch(
            tenant=tenant, invoices=newly_overdue, event=notifications.OVERDUE, notify=notify
        )
        acted += len(newly_overdue)

    return acted


def _reminder_days(tenant) -> tuple[int, ...]:
    """§12 calls the reminder offsets configurable; this is where that lands."""
    from core.tenancy.models import TenantSettings

    settings = TenantSettings.objects.filter(tenant_id=tenant.pk).first()
    finance = (settings.finance if settings else None) or {}
    days = finance.get("reminder_days")
    if not isinstance(days, list) or not days:
        return DEFAULT_REMINDER_DAYS
    valid = tuple(int(day) for day in days if isinstance(day, int) and day >= 0)
    return valid or DEFAULT_REMINDER_DAYS


def _send_batch(*, tenant, invoices: list[FeeInvoice], event: str, notify) -> int:
    """One `notify()` call per invoice, for the reason `_notify_issued` gives.

    The previous shape called `notify()` once for the *whole* sweep with a
    context built from `invoices[0]` and, when more than one invoice was in
    play, an `outstanding` total summed across every family in the batch —
    every other family then saw a reminder naming a different child, a
    different invoice number, and a total that was not even their own balance.
    Reminders and overdue notices are exactly as per-family as an
    invoice-issued notice, so they need the same fix.
    """
    from core.notifications.services import Recipient

    if not invoices:
        return 0
    notified = 0
    _, users_by_student = _recipients_for(invoices)
    for invoice in invoices:
        recipients = [
            Recipient(user_id=user_id) for user_id in users_by_student.get(invoice.student_id, [])
        ]
        if not recipients:
            continue
        notify(
            event,
            tenant_id=tenant.pk,
            recipients=recipients,
            context={
                "school.name": tenant.name,
                "student.first_name": invoice.student.first_name,
                "invoice_no": invoice.invoice_no,
                "amount": str(invoice.balance_due),
                "due_date": invoice.due_date.isoformat(),
            },
            source_type="fee_invoice",
            source_id=invoice.pk,
        )
        notified += len(recipients)
    return notified


@shared_task(base=TenantAwareTask, bind=True)
def import_settlement_file_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """§7.2's reconciliation, off the request path.

    A settlement file is hundreds of rows and each match is a full payment —
    balance check, receipt, ledger posting — so this is bulk work by any
    measure. It never re-raises: the job row is the only place a caller polling
    `GET /jobs/{id}` learns it failed.
    """
    import base64

    from apps.fees_finance import services
    from apps.fees_finance.adapters import adapter_for
    from apps.fees_finance.models import ImportStatus, VoucherCollectionImport
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(uuid.UUID(tenant_id)):
        job = BackgroundJob.objects.get(pk=job_id)
    mark_running(job=job)

    try:
        with tenant_atomic(uuid.UUID(tenant_id)):
            voucher_import = VoucherCollectionImport.objects.select_related("file").get(
                pk=job.payload["voucher_import_id"]
            )
            # The bytes travel in the job payload, base64-encoded, which is the
            # platform's established import shape (`core.jobs`' own prune sweep
            # notes these rows carry base64 payloads and are the heavier
            # retention sweep). The `File` row still exists and is still linked:
            # a settlement file is a financial record a school has to retain,
            # though no route serves the original yet.
            parsed = adapter_for(voucher_import.provider).parse(
                base64.b64decode(job.payload["content_base64"])
            )
            # Whole-file problems (unreadable, missing columns) are recorded
            # before matching, so an accountant sees why nothing posted rather
            # than an empty result.
            voucher_import.exceptions = parsed.problems
            result = services.apply_settlement_rows(
                voucher_import=voucher_import,
                rows=parsed.rows,
                actor_id=uuid.UUID(actor_id),
                tenant_id=uuid.UUID(tenant_id),
            )
        mark_succeeded(job=job, result=result)
    except Exception as exc:  # noqa: BLE001 — see the module docstring.
        with tenant_atomic(uuid.UUID(tenant_id)):
            VoucherCollectionImport.objects.filter(pk=job.payload["voucher_import_id"]).update(
                status=ImportStatus.FAILED
            )
        mark_failed(job=job, error=str(exc))


@shared_task(
    base=TenantAwareTask,
    bind=True,
    time_limit=VOUCHER_RUN_TIME_LIMIT_SECONDS,
    soft_time_limit=VOUCHER_RUN_SOFT_TIME_LIMIT_SECONDS,
)
def print_voucher_run_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """`POST /vouchers:issue-run`'s worker (`voucher_runs.run_job`), once per job."""
    from apps.fees_finance.voucher_runs import run_job
    from core.jobs.services import claim_queued_job

    job = claim_queued_job(tenant_id=uuid.UUID(tenant_id), job_id=job_id)
    if job is not None:
        run_job(job, actor_id=uuid.UUID(actor_id))


@shared_task(base=TenantAwareTask)
def render_receipt_task(
    *, tenant_id: str, receipt_id: str, actor_id: str | None = None
) -> dict[str, str]:
    """Render one receipt to PDF and attach it.

    Asynchronous because WeasyPrint is the slowest thing this platform does and
    a cashier should not wait on it — the receipt row and its number already
    exist, so the parent has proof of payment whether or not the PDF is ready.
    """
    from apps.fees_finance import documents, uploads
    from apps.fees_finance.models import Receipt
    from core.files.services import create_ready_file
    from core.tenancy.context import tenant_atomic
    from core.tenancy.models import Tenant

    with tenant_atomic(uuid.UUID(tenant_id)):
        receipt = Receipt.objects.select_related("payment__fee_invoice", "payment__student").get(
            pk=receipt_id
        )
        school = Tenant.objects.get(pk=tenant_id)
        data = documents.render_receipt(
            receipt=receipt,
            payment=receipt.payment,
            invoice=receipt.payment.fee_invoice,
            student=receipt.payment.student,
            school_name=school.name,
        )
        stored = create_ready_file(
            tenant_id=uuid.UUID(tenant_id),
            purpose=uploads.RECEIPT.key,
            original_name=f"receipt-{receipt.receipt_no}.pdf",
            mime_type="application/pdf",
            data=data,
            # Whoever took the payment; None when a gateway callback or the
            # reconciliation confirmed it and no person did.
            actor_id=uuid.UUID(actor_id) if actor_id else None,
        )
        Receipt.objects.filter(pk=receipt.pk).update(pdf_file=stored)

    return {"receipt_id": str(receipt_id), "file_id": str(stored.pk)}


@shared_task
def expire_fee_vouchers() -> dict[str, int]:
    """Nightly. §7.2 — an unpaid voucher past its due date is void.

    It matters that this runs: an expired voucher still sitting `issued` would
    be matched by a late settlement file and post a payment for an amount the
    invoice may no longer owe.
    """
    from apps.fees_finance.services import expire_tenant_vouchers

    return for_each_tenant(expire_tenant_vouchers, job="fees-voucher-expiry")


@shared_task
def expire_pending_online_payments() -> dict[str, int]:
    """Every 15 minutes: fail online checkouts left pending past their TTL.

    A pending checkout holds back the invoice's available balance, so an
    abandoned one would keep refusing the cashier. A payment the provider later
    reports paid still confirms (and is flagged `paid_after_failed`).
    """
    from apps.fees_finance.services import expire_tenant_pending_online_payments

    return for_each_tenant(expire_tenant_pending_online_payments, job="fees-online-payment-expiry")


@shared_task
def reconcile_gateway_payments(day: str | None = None) -> dict[str, int]:
    """Daily: reconcile online payments against each provider's list (ADR-0034).

    Yesterday (UTC) by default; `day` (ISO date) re-runs a given day, which is
    safe because reconciliation is idempotent. Non-atomic per tenant: the
    provider is called outside any transaction, and each event is applied in
    its own. A provider outage skips that tenant and is logged. A suspended school is
    visited too: money already paid must post, and the family gets its receipt.
    """
    from functools import partial

    from django.utils import timezone

    from apps.fees_finance import services

    target = (
        datetime.date.fromisoformat(day)
        if day
        else timezone.now().date() - datetime.timedelta(days=1)
    )
    return for_each_tenant(
        partial(services.reconcile_tenant_gateway_payments, day=target),
        job="fees-gateway-reconciliation",
        atomic=False,
    )


@shared_task(base=TenantAwareTask)
def notify_payment_received(*, tenant_id: str, payment_id: str) -> dict[str, int]:
    """§12's `fees.payment-receipt`, to the family that paid.

    Queued on `transaction.on_commit` by the recording endpoint, so a
    notification is never sent for a payment that rolled back — the guarantee
    the whole `record_payment` transaction exists to provide.
    """
    from apps.fees_finance.models import Payment
    from core.notifications.services import notify
    from core.tenancy.context import tenant_atomic
    from core.tenancy.models import Tenant

    with tenant_atomic(uuid.UUID(tenant_id)):
        payment = Payment.objects.select_related("student", "fee_invoice", "receipt").get(
            pk=payment_id
        )
        recipients, _ = _recipients_for([payment.fee_invoice])
        if not recipients:
            return {"notified": 0}
        school = Tenant.objects.get(pk=tenant_id)
        notify(
            notifications.PAYMENT_RECEIPT,
            tenant_id=uuid.UUID(tenant_id),
            recipients=recipients,
            context={
                "school.name": school.name,
                "student.first_name": payment.student.first_name,
                "receipt_no": payment.receipt.receipt_no,
                "amount": str(payment.amount),
                "invoice_no": payment.fee_invoice.invoice_no,
            },
            source_type="payment",
            source_id=payment.pk,
        )
    return {"notified": len(recipients)}


@shared_task(base=TenantAwareTask)
def notify_refund_status(*, tenant_id: str, refund_id: str) -> dict[str, int]:
    """§12's `fees.refund-status`, on each decision and on processing.

    Fired from the transition rather than from a status sweep, so a family hears
    once per actual decision — the distinction attendance's review turned into a
    rule after a sweep re-sent the same message on every run.
    """
    from apps.fees_finance.models import Refund
    from core.notifications.services import notify
    from core.tenancy.context import tenant_atomic
    from core.tenancy.models import Tenant

    with tenant_atomic(uuid.UUID(tenant_id)):
        refund = Refund.objects.select_related("student", "payment__fee_invoice").get(pk=refund_id)
        recipients, _ = _recipients_for([refund.payment.fee_invoice])
        if not recipients:
            return {"notified": 0}
        school = Tenant.objects.get(pk=tenant_id)
        notify(
            notifications.REFUND_STATUS,
            tenant_id=uuid.UUID(tenant_id),
            recipients=recipients,
            context={
                "school.name": school.name,
                "student.first_name": refund.student.first_name,
                "amount": str(refund.amount),
                "status": refund.get_status_display().lower(),
                "reason": refund.decision_note or refund.reason,
            },
            source_type="refund",
            source_id=refund.pk,
        )
    return {"notified": len(recipients)}


@shared_task(base=TenantAwareTask)
def notify_invoice_issued(*, tenant_id: str, invoice_id: str) -> dict[str, int]:
    """§12's `fees.invoice-issued` for one invoice raised outside a bulk run."""
    return {"notified": _notify_issued(tenant_id=uuid.UUID(tenant_id), invoice_ids=[invoice_id])}


@shared_task(base=TenantAwareTask, bind=True)
def export_finance_report_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """§13's export lane — the same rows the synchronous endpoint returns.

    The rows are recomputed here rather than carried in the job payload: a
    payload big enough to hold a year's aging report is a payload big enough to
    be the reason the export exists.

    **The scope is recomputed too, from the requesting user.** A report is read
    as authoritative, so an export must not widen what its requester could see
    inline — which it would if the job re-queried the tables without the record
    scope the endpoint applied. For money that is not a cosmetic concern: it
    would put one family's balance in another family's spreadsheet. It is read
    under the key the enqueuing request was admitted on (`scope_permission`,
    core/exports/scope.py), and a job without one fails closed.
    """
    import datetime as _datetime

    from apps.fees_finance import reports, services, uploads
    from core.exports import tabular
    from core.exports.scope import MISSING_SCOPE_PERMISSION, job_scope_permission
    from core.files.services import create_ready_file
    from core.rbac.models import User
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(uuid.UUID(tenant_id)):
        job = BackgroundJob.objects.get(pk=job_id)
    mark_running(job=job)

    permission = job_scope_permission(job.payload)
    if permission is None:
        mark_failed(job=job, error=MISSING_SCOPE_PERMISSION)
        return

    try:
        with tenant_atomic(uuid.UUID(tenant_id)):
            payload = job.payload
            requester = User.objects.get(pk=payload["requested_by"])
            # No `limit`: the job is the unbounded path, which is the whole
            # reason the endpoint hands it anything over the inline ceiling.
            rows = services.build_report_rows(
                kind=payload["kind"],
                user=requester,
                permission=permission,
                date_from=_datetime.date.fromisoformat(payload["date_from"]),
                date_to=_datetime.date.fromisoformat(payload["date_to"]),
                student_id=payload.get("student_id"),
                group_by=payload.get("group_by", "day"),
                filters=reports.ReportFilters.from_payload(payload),
            )

            fmt = payload.get("format", "csv")
            title = payload["kind"].replace("-", " ").capitalize()
            data, mime_type, extension = tabular.render(rows, fmt=fmt, title=title)
            file = create_ready_file(
                tenant_id=uuid.UUID(tenant_id),
                purpose=uploads.REPORT_EXPORT.key,
                original_name=f"fees-{payload['kind']}.{extension}",
                mime_type=mime_type,
                data=data,
                actor_id=uuid.UUID(actor_id),
            )
        mark_succeeded(
            job=job,
            result={"result_file_id": str(file.pk), "rows": len(rows), "format": fmt},
        )
    except Exception as exc:  # noqa: BLE001 — see the module docstring.
        mark_failed(job=job, error=str(exc))
