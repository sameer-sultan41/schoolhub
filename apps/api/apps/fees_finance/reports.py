"""§13's reports, as pure query functions.

Separate from `services.py` for the reason `ledger.py` is: this is a
self-contained query engine two callers use — the synchronous endpoint and the
export job — and mixing it into the write path would bury the module's largest
reads.

**No query inside a loop, anywhere in this file.** An aging report over a
school's year is exactly the shape `ENGINEERING_STANDARDS.md` §3's N+1 rule
exists for, and every function here is asserted with `assertNumQueries` so a
later refactor that reintroduces one fails rather than merely slows. Each
returns plain rows — dicts of scalars — so the serializer, the CSV writer and
the PDF renderer all read the same numbers.

Every function takes an **already-scoped queryset** rather than building its
own. §13's closing line gives role visibility, and for money that is not a
cosmetic concern: a report that queried the table directly would show one
family another family's balance. A report is read as authoritative, which is
exactly why it is the worst place to lose record scope.

Aging in particular buckets **in SQL**. A Python loop over a year of invoices
would return the right answer and time out on the school that most needs it.
"""

from __future__ import annotations

import datetime
import uuid
from dataclasses import dataclass
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from django.db.models import (
    Case,
    Count,
    DecimalField,
    Exists,
    F,
    OuterRef,
    Q,
    QuerySet,
    Sum,
    Value,
    When,
)
from django.db.models.functions import Coalesce, TruncDate
from django.utils import timezone

from apps.fees_finance.models import (
    Budget,
    BudgetStatus,
    Discount,
    Expense,
    FeeInvoice,
    Fine,
    FineStatus,
    InvoiceStatus,
    LedgerAccountType,
    LedgerEntry,
    LedgerReferenceType,
    Payment,
    PaymentStatus,
    Refund,
    RefundStatus,
    Scholarship,
)
from apps.student_management.models import StudentEnrollment
from core.money import ZERO, quantize_money

#: §13's aging buckets. Upper bounds in days past the due date; the last bucket
#: is open-ended. Named rather than inlined because the report, the defaulter
#: list and the dashboard all have to agree on where 30 days ends.
AGING_BUCKETS: tuple[tuple[str, int | None], ...] = (
    ("0-30", 30),
    ("31-60", 60),
    ("61-90", 90),
    ("90+", None),
)

_MONEY = DecimalField(max_digits=12, decimal_places=2)
_ZERO = Value(ZERO, output_field=_MONEY)


@dataclass(frozen=True)
class ReportFilters:
    """§13's campus, session and class narrowing, shared by every kind that has a student.

    Applied to the already record-scoped queryset, so a filter can only ever
    narrow what the caller may read. An id from another tenant matches nothing
    under RLS, which is the cross-tenant answer a filter should give (a report
    is a list, so "nothing" is the 404-equivalent here).
    """

    campus_id: uuid.UUID | None = None
    academic_session_id: uuid.UUID | None = None
    class_id: uuid.UUID | None = None

    @classmethod
    def from_payload(cls, payload: dict) -> ReportFilters:
        """The filters an export job carries as strings in its payload."""

        def read(key: str) -> uuid.UUID | None:
            value = payload.get(key)
            return uuid.UUID(value) if value else None

        return cls(
            campus_id=read("campus_id"),
            academic_session_id=read("academic_session_id"),
            class_id=read("class_id"),
        )


#: Which of `ReportFilters`' fields each kind accepts, so the query serializer can
#: refuse the rest with a field error instead of silently ignoring them. The
#: student-less ledger kinds take none (their rows have no student or invoice
#: dimension); `expense-register` takes campus alone (`Expense.campus`).
_STUDENT_FILTERS = frozenset({"campus_id", "academic_session_id", "class_id"})
REPORT_FILTERS_BY_KIND: dict[str, frozenset[str]] = {
    "collection": _STUDENT_FILTERS,
    "outstanding-aging": _STUDENT_FILTERS,
    # One student's statement: their campus is not a dimension of it.
    "student-ledger": _STUDENT_FILTERS - {"campus_id"},
    "grant-register": _STUDENT_FILTERS,
    "income-vs-expense": frozenset(),
    "budget-variance": frozenset(),
    "expense-register": frozenset({"campus_id"}),
    "trial-balance": frozenset(),
}


#: Kinds that read a balance kept only as it is now, so the request serializers refuse any other
#: day. Not checked when rows are built: an export queued at 23:59 must still run (ADR-0075).
TODAY_ONLY_KINDS = frozenset({"outstanding-aging"})


def _enrolled(
    queryset: QuerySet,
    *,
    session_id: uuid.UUID | None = None,
    class_id: uuid.UUID | None = None,
    session_ref: str | None = None,
    current_session: bool = False,
) -> QuerySet:
    """Keep rows whose student has an enrollment in the given session and class.

    For tables with no invoice to read the class from (discounts, scholarships,
    fines). An `Exists` rather than a join: a student can hold enrollments in
    several sessions, and a join would repeat the row once per match.
    `session_ref` pins the enrollment to the row's own session column;
    `current_session` pins it to the tenant's current session.
    Soft-deleted enrollments never match (L50).
    """
    enrollments = StudentEnrollment.objects.alive().filter(student_id=OuterRef("student_id"))
    if current_session:
        enrollments = enrollments.filter(academic_session__is_current=True)
    if session_id is not None:
        enrollments = enrollments.filter(academic_session_id=session_id)
    if session_ref is not None:
        enrollments = enrollments.filter(academic_session_id=OuterRef(session_ref))
    if class_id is not None:
        enrollments = enrollments.filter(school_class_id=class_id)
    return queryset.filter(Exists(enrollments))


def _invoice_narrowed(
    queryset: QuerySet, filters: ReportFilters | None, *, prefix: str = ""
) -> QuerySet:
    """Campus (the student's), session and class (the invoice's billing snapshot).

    `prefix` is the path to the invoice from the queryset's model, so payments
    (`fee_invoice__`) and refunds (`payment__fee_invoice__`) share this with
    invoices themselves.
    """
    if filters is None:
        return queryset
    if filters.campus_id is not None:
        queryset = queryset.filter(student__campus_id=filters.campus_id)
    if filters.academic_session_id is not None:
        queryset = queryset.filter(**{f"{prefix}academic_session_id": filters.academic_session_id})
    if filters.class_id is not None:
        queryset = queryset.filter(
            **{f"{prefix}student_enrollment__school_class_id": filters.class_id}
        )
    return queryset


def filter_invoices(queryset: QuerySet[FeeInvoice], filters: ReportFilters | None):
    return _invoice_narrowed(queryset, filters)


def filter_payments(queryset: QuerySet[Payment], filters: ReportFilters | None):
    return _invoice_narrowed(queryset, filters, prefix="fee_invoice__")


def filter_refunds(queryset: QuerySet[Refund], filters: ReportFilters | None):
    return _invoice_narrowed(queryset, filters, prefix="payment__fee_invoice__")


def _session_grant_narrowed(queryset: QuerySet, filters: ReportFilters | None) -> QuerySet:
    """Discounts and scholarships name their session; the class is the student's in it."""
    if filters is None:
        return queryset
    if filters.campus_id is not None:
        queryset = queryset.filter(student__campus_id=filters.campus_id)
    if filters.academic_session_id is not None:
        queryset = queryset.filter(academic_session_id=filters.academic_session_id)
    if filters.class_id is not None:
        queryset = _enrolled(queryset, class_id=filters.class_id, session_ref="academic_session_id")
    return queryset


def filter_discounts(queryset: QuerySet[Discount], filters: ReportFilters | None):
    return _session_grant_narrowed(queryset, filters)


def filter_scholarships(queryset: QuerySet[Scholarship], filters: ReportFilters | None):
    return _session_grant_narrowed(queryset, filters)


def filter_fines(queryset: QuerySet[Fine], filters: ReportFilters | None):
    """A fine has no session of its own: it is where its student's enrollment is.

    The rule is exclusive, so one fine counts under one class: with a session, the
    student's enrollment in that session (and class, if given); with a class alone,
    the enrollment in the current session. A student's older enrollments never
    place a fine in a class.
    """
    if filters is None:
        return queryset
    if filters.campus_id is not None:
        queryset = queryset.filter(student__campus_id=filters.campus_id)
    if filters.academic_session_id is not None or filters.class_id is not None:
        queryset = _enrolled(
            queryset,
            session_id=filters.academic_session_id,
            class_id=filters.class_id,
            current_session=filters.academic_session_id is None,
        )
    return queryset


def _capped(rows, limit: int | None):
    """Apply the caller's row cap as a queryset slice.

    A slice, not a Python truncation: the point of the cap is that the rows are
    never built, so it has to reach SQL as a LIMIT. `None` means unbounded,
    which is what the export job asks for.
    """
    return rows if limit is None else rows[:limit]


def _as_dicts(rows) -> list[dict]:
    """`.values()` yields TypedDict rows; every caller here wants plain dicts."""
    return [dict(row) for row in rows]


def _confirmed_in_period(
    queryset: QuerySet[Payment],
    *,
    date_from: datetime.date,
    date_to: datetime.date,
    tz: ZoneInfo,
) -> QuerySet[Payment]:
    """Confirmed payments whose day in ``tz``, the school's zone, is in the period."""
    return queryset.annotate(paid_on=TruncDate("paid_at", tzinfo=tz)).filter(
        status=PaymentStatus.CONFIRMED, paid_on__gte=date_from, paid_on__lte=date_to
    )


def _paid_out_in_period(
    queryset: QuerySet[Refund],
    *,
    date_from: datetime.date,
    date_to: datetime.date,
    tz: ZoneInfo,
) -> QuerySet[Refund]:
    """Refunds paid out on a day of the period in ``tz``, whenever their payment was taken."""
    return queryset.annotate(paid_out_on=TruncDate("processed_at", tzinfo=tz)).filter(
        status=RefundStatus.PROCESSED, paid_out_on__gte=date_from, paid_out_on__lte=date_to
    )


#: Per grouping: the row's key, and the payment and refund columns that fill it. A refund counts
#: under the method and person it was paid out by, not those of its payment (ADR-0075).
_COLLECTION_GROUPS = {
    "day": ("day", "paid_on", "paid_out_on"),
    "method": ("method", "method", "method"),
    "cashier": ("received_by", "received_by", "processed_by"),
}


def collection_report(
    queryset: QuerySet[Payment],
    *,
    refunds: QuerySet[Refund],
    date_from: datetime.date,
    date_to: datetime.date,
    tz: ZoneInfo,
    group_by: str = "day",
    limit: int | None = None,
) -> list[dict]:
    """§13.1 — what was collected, by day, method or cashier. Days are days in ``tz``.

    Only **confirmed** payments. A pending gateway payment in a collection
    report is money the school has not got, and an accountant reconciling
    against a bank statement would spend the afternoon looking for it.

    `total` is what was taken, `refunded` what was paid back, `net` the difference. A group with
    only a refund has its own row, with a negative net.

    One query per source, merged here: a refund's group need not hold any payment. The groups are
    few (days, methods, cashiers), so the cap is applied after the merge.
    """
    key, paid_column, refund_column = _COLLECTION_GROUPS[group_by]
    period: dict[str, Any] = {"date_from": date_from, "date_to": date_to, "tz": tz}
    taken = (
        _confirmed_in_period(queryset, **period)
        .values(group=F(paid_column))
        .annotate(total=Coalesce(Sum("amount"), _ZERO), count=Count("id"))
    )
    returned = (
        _paid_out_in_period(refunds, **period)
        .values(group=F(refund_column))
        .annotate(refunded=Coalesce(Sum("amount"), _ZERO))
    )

    groups: dict[Any, dict[str, Any]] = {
        row["group"]: {
            key: row["group"],
            "total": row["total"],
            "count": row["count"],
            "refunded": ZERO,
        }
        for row in taken
    }
    for row in returned:
        group = groups.setdefault(
            row["group"], {key: row["group"], "total": ZERO, "count": 0, "refunded": ZERO}
        )
        group["refunded"] = row["refunded"]
    for group in groups.values():
        group["net"] = group["total"] - group["refunded"]

    if group_by == "day":
        rows = sorted(groups.values(), key=lambda row: row[key])
    else:
        # The key breaks a tie, so the same rows always come back in the same order.
        rows = sorted(groups.values(), key=lambda row: (-row["total"], str(row[key])))
    return rows if limit is None else rows[:limit]


def outstanding_and_aging(
    queryset: QuerySet[FeeInvoice],
    *,
    as_of: datetime.date | None = None,
    limit: int | None = None,
) -> list[dict]:
    """§13.2 — one row per student, with their balance split into buckets.

    **Bucketed in SQL** with a single `CASE`, so a school's whole receivable
    ledger is one query regardless of how many invoices it holds. The
    alternative — reading every unpaid invoice and bucketing in Python — is the
    timeout, and it is why `test_aging_is_one_query` exists.

    Canceled invoices are excluded, and so are settled ones: a zero balance is
    not an outstanding balance, and including it would make every paid-up family
    appear on the defaulter list at 0.

    ``as_of`` only places a balance in a bucket. The balance itself is always today's, so a
    request may name no other day (`TODAY_ONLY_KINDS`).
    """
    today = as_of or timezone.localdate()
    rows = (
        _unpaid(queryset)
        .values(
            "student_id", "student__admission_number", "student__first_name", "student__last_name"
        )
        .annotate(
            total_outstanding=Coalesce(Sum("balance_due"), _ZERO),
            invoice_count=Count("id"),
            **_aging_sums(today),
        )
        .order_by("-total_outstanding")
    )
    return _as_dicts(_capped(rows, limit))


def _unpaid(queryset: QuerySet[FeeInvoice]) -> QuerySet[FeeInvoice]:
    """Owing money and not canceled: what aging reads."""
    return queryset.exclude(status=InvoiceStatus.CANCELED).filter(balance_due__gt=0)


def _aging_sums(today: datetime.date) -> dict[str, Coalesce]:
    """Not-yet-due plus §13's four buckets, each a conditional `SUM` of `balance_due`.

    Shared by the per-student report and the whole-set totals, so both put day 30
    in the same bucket.

    `default=_ZERO` and `output_field` on each `Case` are both load-bearing:
    without a default every non-matching row contributes NULL, and without an
    explicit output field PostgreSQL cannot infer the type of a `CASE` whose
    branches are all NULL, which is a database error, but only for the school
    whose data happens to trigger it.
    """

    def conditional_sum(condition: Q) -> Coalesce:
        return Coalesce(
            Sum(Case(When(condition, then=F("balance_due")), default=_ZERO, output_field=_MONEY)),
            _ZERO,
        )

    def bucket(lower: int, upper: int | None) -> Coalesce:
        overdue_days = Q(due_date__lte=today - datetime.timedelta(days=lower))
        if upper is not None:
            overdue_days &= Q(due_date__gt=today - datetime.timedelta(days=upper))
        return conditional_sum(overdue_days)

    return {
        # Not yet due: everything with a due date still ahead.
        "not_yet_due": conditional_sum(Q(due_date__gt=today)),
        "bucket_0_30": bucket(0, 30),
        "bucket_31_60": bucket(30, 60),
        "bucket_61_90": bucket(60, 90),
        "bucket_90_plus": bucket(90, None),
    }


def aging_totals(
    queryset: QuerySet[FeeInvoice], *, as_of: datetime.date | None = None
) -> dict[str, Any]:
    """§13.2 over the whole scoped set in one aggregate query: no per-student rows.

    What an AI summary reads (AI-FEE-02), so a school with more families owing
    than the inline report's row cap still gets its summary.
    """
    today = as_of or timezone.localdate()
    return _unpaid(queryset).aggregate(
        total_outstanding=Coalesce(Sum("balance_due"), _ZERO),
        invoice_count=Count("id"),
        student_count=Count("student_id", distinct=True),
        **_aging_sums(today),
    )


def collection_totals(
    queryset: QuerySet[Payment],
    *,
    refunds: QuerySet[Refund],
    date_from: datetime.date,
    date_to: datetime.date,
    tz: ZoneInfo,
) -> dict[str, Any]:
    """§13.1's grand totals and payment count, with `collection_report`'s filters."""
    period: dict[str, Any] = {"date_from": date_from, "date_to": date_to, "tz": tz}
    taken = _confirmed_in_period(queryset, **period).aggregate(
        total=Coalesce(Sum("amount"), _ZERO), count=Count("id")
    )
    refunded = _paid_out_in_period(refunds, **period).aggregate(
        refunded=Coalesce(Sum("amount"), _ZERO)
    )["refunded"]
    return {**taken, "refunded": refunded, "net": taken["total"] - refunded}


def grant_register_counts(
    *,
    discounts: QuerySet[Discount],
    scholarships: QuerySet[Scholarship],
    fines: QuerySet[Fine],
) -> dict[str, Any]:
    """§13.4 counted rather than listed: grants by status, and the waived fines' total.

    Three grouped queries, none per row, and no name, student or approver column.
    """
    rows: list[dict[str, Any]] = []
    for kind, source in (("discount", discounts), ("scholarship", scholarships)):
        rows.extend(
            {"kind": kind, "status": row["status"], "count": row["count"]}
            for row in source.values("status").annotate(count=Count("id")).order_by("status")
        )
    waived = fines.filter(status=FineStatus.WAIVED).aggregate(
        count=Count("id"), total=Coalesce(Sum("amount"), _ZERO)
    )
    if waived["count"]:
        rows.append({"kind": "fine waiver", "status": FineStatus.WAIVED, "count": waived["count"]})
    return {
        "rows": rows,
        "fine_waiver_count": waived["count"],
        "fine_waived_total": waived["total"],
    }


def expense_totals(
    queryset: QuerySet[Expense], *, date_from: datetime.date, date_to: datetime.date
) -> list[dict[str, Any]]:
    """§13's expense register grouped by category and status: no vendor, number or description."""
    return _as_dicts(
        queryset.filter(expense_date__gte=date_from, expense_date__lte=date_to)
        .values("expense_category__name", "status")
        .annotate(
            count=Count("id"),
            total=Coalesce(Sum("amount"), _ZERO),
            tax=Coalesce(Sum("tax_amount"), _ZERO),
        )
        .order_by("expense_category__name", "status")
    )


def student_ledger(
    *,
    student_id,
    invoices: QuerySet[FeeInvoice],
    payments: QuerySet[Payment],
    refunds: QuerySet[Refund],
    limit: int | None = None,
) -> list[dict]:
    """§13.3 — one student's chronological statement.

    Three scoped querysets rather than one, because a statement interleaves
    three different kinds of event and each has its own record scope applied by
    the caller. Merged and sorted in Python — **the only sort in this file that
    is** — because three heterogeneous sources cannot be ordered by SQL without
    a UNION whose columns would have to be forced to match, and a statement is
    one student's history rather than a school-scale scan.
    """
    entries: list[dict] = []

    for invoice in (
        invoices.filter(student_id=student_id)
        .exclude(status=InvoiceStatus.CANCELED)
        .values(
            "id",
            "invoice_no",
            "issue_date",
            "period_label",
            "balance_due",
            "subtotal",
            "discount_total",
            "fine_total",
        )
    ):
        charged = quantize_money(
            invoice["subtotal"] - invoice["discount_total"] + invoice["fine_total"]
        )
        entries.append(
            {
                "date": invoice["issue_date"],
                "kind": "invoice",
                "reference": invoice["invoice_no"],
                "description": invoice["period_label"] or "Fee invoice",
                "debit": charged,
                "credit": ZERO,
            }
        )

    for payment in payments.filter(student_id=student_id, status=PaymentStatus.CONFIRMED).values(
        "id", "amount", "paid_at", "method", "receipt__receipt_no"
    ):
        entries.append(
            {
                "date": payment["paid_at"].date() if payment["paid_at"] else None,
                "kind": "payment",
                "reference": payment["receipt__receipt_no"] or "",
                "description": payment["method"].replace("_", " ").capitalize(),
                "debit": ZERO,
                "credit": quantize_money(payment["amount"]),
            }
        )

    for refund in refunds.filter(student_id=student_id, status=RefundStatus.PROCESSED).values(
        "id", "amount", "processed_at", "reason"
    ):
        entries.append(
            {
                "date": refund["processed_at"].date() if refund["processed_at"] else None,
                "kind": "refund",
                "reference": "",
                "description": f"Refund: {refund['reason']}"[:255],
                "debit": quantize_money(refund["amount"]),
                "credit": ZERO,
            }
        )

    entries.sort(key=lambda row: (row["date"] or datetime.date.min, row["kind"]))

    # A running balance, which is the column a parent actually reads. Computed
    # here rather than in SQL because it depends on the merged order above.
    running = ZERO
    for entry in entries:
        running = quantize_money(running + entry["debit"] - entry["credit"])
        entry["balance"] = running

    return entries if limit is None else entries[:limit]


def grant_and_waiver_register(
    *,
    discounts: QuerySet[Discount],
    scholarships: QuerySet[Scholarship],
    fines: QuerySet[Fine],
    limit: int | None = None,
) -> list[dict]:
    """§13.4 — every reduction granted and every fine waived, with its approver.

    The report an auditor asks for first, which is why `approved_by` /
    `waived_by` is on every row: a reduction nobody is recorded as having
    authorised is the finding, and the CHECKs on those tables exist so this
    report cannot come back with a blank in that column.

    Three sources normalized to one row shape, built field by field rather than
    by spreading each source's own dict. The shapes genuinely differ — a
    scholarship has `coverage_type` where a discount has `discount_type`, and a
    waived fine has neither — so one explicit mapping per source is both what
    the types require and what makes the CSV column order obvious.
    """
    rows: list[dict] = []

    for discount in discounts.values(
        "id",
        "name",
        "discount_type",
        "value",
        "status",
        "approved_by",
        "student__admission_number",
        "created_at",
    ):
        rows.append(
            {
                "id": discount["id"],
                "kind": "discount",
                "name": discount["name"],
                "value_type": discount["discount_type"],
                "value": discount["value"],
                "status": discount["status"],
                "approved_by": discount["approved_by"],
                "admission_number": discount["student__admission_number"],
                "granted_at": discount["created_at"],
            }
        )

    for scholarship in scholarships.values(
        "id",
        "name",
        "coverage_type",
        "value",
        "status",
        "approved_by",
        "student__admission_number",
        "created_at",
    ):
        rows.append(
            {
                "id": scholarship["id"],
                "kind": "scholarship",
                "name": scholarship["name"],
                "value_type": scholarship["coverage_type"],
                "value": scholarship["value"],
                "status": scholarship["status"],
                "approved_by": scholarship["approved_by"],
                "admission_number": scholarship["student__admission_number"],
                "granted_at": scholarship["created_at"],
            }
        )

    for fine in fines.filter(status=FineStatus.WAIVED).values(
        "id",
        "fine_type",
        "amount",
        "status",
        "waived_by",
        "waived_reason",
        "student__admission_number",
        "created_at",
    ):
        rows.append(
            {
                "id": fine["id"],
                "kind": "fine_waiver",
                "name": fine["fine_type"],
                "value_type": "fixed",
                "value": fine["amount"],
                "status": fine["status"],
                "approved_by": fine["waived_by"],
                "admission_number": fine["student__admission_number"],
                "granted_at": fine["created_at"],
            }
        )

    rows.sort(key=lambda row: row["granted_at"], reverse=True)
    return rows if limit is None else rows[:limit]


def income_vs_expense(
    queryset: QuerySet[LedgerEntry],
    *,
    date_from: datetime.date,
    date_to: datetime.date,
    limit: int | None = None,
) -> list[dict]:
    """§13.5 — income and expense by account over a period.

    Read from `ledger_entries`, not from invoices and expenses. That is the
    whole reason the ledger exists: a reversed payment and a rejected expense
    both stop counting automatically, where summing the source documents would
    require every report to know each document's lifecycle.
    """
    rows = (
        queryset.filter(
            entry_date__gte=date_from,
            entry_date__lte=date_to,
            ledger_account__account_type__in=[
                LedgerAccountType.INCOME,
                LedgerAccountType.EXPENSE,
            ],
        )
        .values(
            "ledger_account_id",
            "ledger_account__code",
            "ledger_account__name",
            "ledger_account__account_type",
        )
        .annotate(
            total_debit=Coalesce(Sum("debit"), _ZERO),
            total_credit=Coalesce(Sum("credit"), _ZERO),
        )
        .order_by("ledger_account__account_type", "ledger_account__code")
    )

    out = []
    for row in _capped(rows, limit):
        # Income accounts are credited and expense accounts debited, so the
        # meaningful figure is the natural balance of each — reported as a
        # positive number in both cases, because "income: -50,000" is a report
        # nobody reads correctly.
        if row["ledger_account__account_type"] == LedgerAccountType.INCOME:
            net = row["total_credit"] - row["total_debit"]
        else:
            net = row["total_debit"] - row["total_credit"]
        out.append({**dict(row), "net": quantize_money(net)})
    return out


def budget_variance(
    queryset: QuerySet[Budget],
    *,
    as_of: datetime.date | None = None,
    limit: int | None = None,
) -> list[dict]:
    """§13.5's second half — planned against actual, per budget.

    Actuals come from posted ledger entries in the budget's own period, which is
    what makes a reversed expense stop counting against it. Two queries: the
    budgets, then one aggregate over the entries for all of their accounts —
    never one query per budget.

    **Keyed on `(account, period)`, not on the account alone.** Two budgets can
    legitimately target the same account with different periods —
    `budgets_one_per_target_and_period` only requires the *pair* to be unique —
    and pooling every account's spend into one tenant-wide-date-range figure
    would hand a Q1 budget the same "actual" as a Q2 budget on the same
    account. A conditional `Sum` per distinct period keeps this at one query
    regardless of how many periods appear among the (capped) budget set.

    **Also keyed on campus, for a campus-scoped budget — through `Expense`,
    not a column on `ledger_entries` itself.** `ledger_entries` genuinely has
    no campus of its own — see `LedgerEntryViewSet.get_queryset`'s docstring
    for why a column-level fix was rejected — but every expense-origin
    posting names the `Expense` it came from, and `Expense.campus` already
    exists. `_campus_expense_spend` below correlates a reversal back to its
    original posting (a reversal's own `reference_id` is that original
    transaction's id) so a reversed expense still stops counting against a
    campus-scoped budget, the same guarantee the tenant-wide figure has. A
    budget against an account nothing but expenses ever post to — which is
    every budget §5.10 describes — gets full campus separation this way with
    no new column and no risk to the "seven mostly-null columns" argument
    `LedgerEntry`'s own docstring makes against widening that table further.
    """
    today = as_of or timezone.localdate()
    budgets = list(
        _capped(
            queryset.filter(status=BudgetStatus.APPROVED)
            .select_related("ledger_account", "expense_category")
            .order_by("period_start", "name"),
            limit,
        )
    )
    if not budgets:
        return []

    account_ids = {
        budget.ledger_account_id
        or (budget.expense_category.ledger_account_id if budget.expense_category else None)
        for budget in budgets
    }
    account_ids.discard(None)

    periods = sorted({(budget.period_start, budget.period_end) for budget in budgets})
    period_index = {period: index for index, period in enumerate(periods)}
    period_annotations = {
        f"spent_{index}": Coalesce(
            Sum(
                Case(
                    When(
                        entry_date__gte=period_start,
                        entry_date__lte=min(today, period_end),
                        then=F("debit") - F("credit"),
                    ),
                    default=_ZERO,
                    output_field=_MONEY,
                )
            ),
            _ZERO,
        )
        for index, (period_start, period_end) in enumerate(periods)
    }

    spend = {
        row["ledger_account_id"]: row
        for row in LedgerEntry.objects.filter(
            ledger_account_id__in=account_ids,
            entry_date__gte=min(period_start for period_start, _ in periods),
            entry_date__lte=min(today, max(period_end for _, period_end in periods)),
        )
        .values("ledger_account_id")
        .annotate(**period_annotations)
    }

    campus_ids = {budget.campus_id for budget in budgets if budget.campus_id}
    campus_spend = (
        _campus_expense_spend(
            account_ids=account_ids, campus_ids=campus_ids, periods=periods, today=today
        )
        if campus_ids
        else {}
    )

    rows = []
    for budget in budgets:
        account_id = budget.ledger_account_id or (
            budget.expense_category.ledger_account_id if budget.expense_category else None
        )
        period = (budget.period_start, budget.period_end)
        if budget.campus_id:
            actual = quantize_money(campus_spend.get((account_id, period, budget.campus_id), ZERO))
        else:
            period_key = f"spent_{period_index[period]}"
            actual = quantize_money(spend.get(account_id, {}).get(period_key, ZERO))
        rows.append(
            {
                "budget_id": str(budget.pk),
                "name": budget.name,
                "period_start": budget.period_start,
                "period_end": budget.period_end,
                "budgeted": budget.amount,
                "actual": actual,
                "variance": quantize_money(budget.amount - actual),
                "utilisation_percent": (
                    quantize_money(actual / budget.amount * Decimal("100"))
                    if budget.amount
                    else ZERO
                ),
            }
        )
    return rows


def _campus_expense_spend(
    *,
    account_ids: set,
    campus_ids: set,
    periods: list[tuple[datetime.date, datetime.date]],
    today: datetime.date,
) -> dict[tuple, Decimal]:
    """Actual spend, per `(account, period, campus)`, for campus-scoped budgets.

    `ledger_entries` carries no campus of its own, but every expense-origin
    posting names the `Expense` it came from (`reference_type=EXPENSE,
    reference_id=<expense id>`), and `Expense.campus` already exists. Three
    queries, none of them per row:

    1. Every expense-origin entry on these accounts, to learn which
       `transaction_id` belongs to which `Expense`.
    2. Those expenses' campuses, narrowed to the campuses actually asked for.
    3. Every entry — original *and* reversal — that names one of those
       transactions, fetched once and bucketed here in Python.

    Step 3 has to include reversals deliberately: `reverse_transaction` posts
    a mirror transaction with its *own* new `transaction_id`, and points back
    at the original one through `reference_id`. Filtering step 3 by
    `reference_type=EXPENSE` alone would miss every reversal, and a reversed
    expense would keep counting against the campus it used to belong to —
    the exact bug the tenant-wide figure's plain `debit - credit` sum avoids
    by not caring about `reference_type` at all. Correlating a reversal back
    to its original's campus here gives a campus-scoped budget the same
    "a reversed expense stops counting" guarantee.

    Bounded rather than one query per row: step 3 fetches every relevant
    entry once, and the bucketing below is a single pass over that one
    result set — the same shape `budget_variance`'s own tenant-wide branch
    uses, just finished in Python because the correlation a SQL `Sum` would
    need spans two tables with no FK between them.
    """
    origin_rows = list(
        LedgerEntry.objects.filter(
            ledger_account_id__in=account_ids,
            reference_type=LedgerReferenceType.EXPENSE,
        ).values_list("transaction_id", "reference_id")
    )
    if not origin_rows:
        return {}

    expense_ids = {expense_id for _, expense_id in origin_rows if expense_id}
    campus_by_expense = dict(
        Expense.objects.filter(pk__in=expense_ids, campus_id__in=campus_ids).values_list(
            "pk", "campus_id"
        )
    )
    campus_by_transaction = {
        transaction_id: campus_by_expense[expense_id]
        for transaction_id, expense_id in origin_rows
        if expense_id in campus_by_expense
    }
    if not campus_by_transaction:
        return {}

    relevant_transaction_ids = list(campus_by_transaction)
    entries = (
        LedgerEntry.objects.filter(
            ledger_account_id__in=account_ids,
            entry_date__gte=min(period_start for period_start, _ in periods),
            entry_date__lte=min(today, max(period_end for _, period_end in periods)),
        )
        .filter(
            Q(transaction_id__in=relevant_transaction_ids)
            | Q(reference_id__in=relevant_transaction_ids)
        )
        .values(
            "ledger_account_id",
            "transaction_id",
            "reference_id",
            "reference_type",
            "debit",
            "credit",
            "entry_date",
        )
    )

    result: dict[tuple, Decimal] = {}
    for entry in entries:
        origin_transaction_id = (
            entry["transaction_id"]
            if entry["reference_type"] == LedgerReferenceType.EXPENSE
            else entry["reference_id"]
        )
        campus_id = campus_by_transaction.get(origin_transaction_id)
        if campus_id is None:
            continue
        for period_start, period_end in periods:
            if period_start <= entry["entry_date"] <= min(today, period_end):
                key = (entry["ledger_account_id"], (period_start, period_end), campus_id)
                result[key] = result.get(key, ZERO) + entry["debit"] - entry["credit"]

    return {key: quantize_money(value) for key, value in result.items()}


def expense_register(
    queryset: QuerySet[Expense],
    *,
    date_from: datetime.date,
    date_to: datetime.date,
    limit: int | None = None,
) -> list[dict]:
    """§13's expense side — what was spent, on what, approved by whom.

    Includes every status so a school can see what is pending as well as what
    is committed; `status` is a column on the row rather than a filter baked in,
    because "what is waiting on me?" and "what did we spend?" are the same
    report to an accountant.
    """
    rows = (
        queryset.filter(expense_date__gte=date_from, expense_date__lte=date_to)
        .values(
            "id",
            "expense_no",
            "expense_date",
            "vendor_name",
            "description",
            "amount",
            "tax_amount",
            "status",
            "approved_by",
            "expense_category__code",
            "expense_category__name",
            "campus__name",
        )
        .order_by("-expense_date", "expense_no")
    )
    return _as_dicts(_capped(rows, limit))


def trial_balance_extract(
    queryset: QuerySet[LedgerEntry],
    *,
    date_from: datetime.date,
    date_to: datetime.date,
    limit: int | None = None,
) -> list[dict]:
    """§13.6 — delegates to `ledger.trial_balance`.

    A thin wrapper on purpose: the trial balance is the ledger's own view of
    itself and belongs beside the posting engine, so having two implementations
    of "what does each account total" is exactly the drift this module avoids
    elsewhere. The scoped `queryset` is passed straight through rather than
    re-derived, so this report and `income_vs_expense` share one scoping story.
    """
    from apps.fees_finance.ledger import trial_balance

    rows = trial_balance(queryset=queryset, date_from=date_from, date_to=date_to)
    return rows if limit is None else rows[:limit]


#: The `kind` values `GET /reports/finance-summary` accepts, mapped to the
#: function that answers each. A dict rather than a chain of `if`s so
#: `test_every_declared_kind_is_answerable` can walk it — a kind the endpoint
#: advertises and cannot serve is worse than one it does not advertise.
REPORT_KINDS = {
    "collection": collection_report,
    "outstanding-aging": outstanding_and_aging,
    "student-ledger": student_ledger,
    "grant-register": grant_and_waiver_register,
    "income-vs-expense": income_vs_expense,
    "budget-variance": budget_variance,
    "expense-register": expense_register,
    "trial-balance": trial_balance_extract,
}
