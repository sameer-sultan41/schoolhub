"""Business rules for `library_stock_audits`: start, scan, compare with the catalogue, close.

An audit charges nobody: a missing copy has no borrower. The lock order is in
`circulation/services.py`.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import (
    BooleanField,
    Case,
    CharField,
    Count,
    Exists,
    OuterRef,
    Q,
    QuerySet,
    Value,
    When,
)
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.library.categories.services import lock_category, subtree_ids
from apps.library.copies.services import set_copy_status
from apps.library.duplicates import violated_constraint
from apps.library.models import (
    NOT_HELD_STATUSES,
    STOCK_AUDIT_OPEN_UNIQUE,
    BookCategory,
    BookCopy,
    BookTitle,
    CopyStatus,
    StockAudit,
    StockAuditDifference,
    StockAuditScan,
    StockAuditStatus,
)
from apps.library.scoping import COPY_SCOPE, reaches_whole_school, readable_under
from apps.library.serializers import collapse_whitespace
from core.api.exceptions import Conflict, DomainRuleViolation
from core.audit.services import record_system_audit
from core.rbac.permissions import AnyOf, RbacUser

ALREADY_OPEN = "A stock audit of this campus and category is already open. Continue that one."
ALREADY_CLOSED = "This stock audit is closed. Reload to see its result."
UNKNOWN_CODE = "No copy has this barcode or accession number."
NOT_IN_AUDIT = "Some of these copies are not part of this audit."

#: Copies named in one refusal; the rest are only counted.
MAX_COPIES_NAMED = 5


def start_audit(*, book_category: BookCategory | None = None, **fields) -> StockAudit:
    """Open an audit. One may be open per campus and category at a time."""
    if book_category is not None:
        lock_category(book_category, field="book_category_id")
    try:
        with transaction.atomic():
            return StockAudit.objects.create(
                book_category=book_category,
                started_at=timezone.now(),
                started_by_id=fields["created_by"],
                **fields,
            )
    except IntegrityError as error:
        if violated_constraint(error) != STOCK_AUDIT_OPEN_UNIQUE:
            raise
        raise Conflict(ALREADY_OPEN) from error


def _lock_open_audit(audit_id: UUID) -> StockAudit:
    """Hold an audit, so a scan and a close wait for each other; 409 once it is closed."""
    audit = StockAudit.objects.select_for_update().get(pk=audit_id)
    if audit.status != StockAuditStatus.OPEN:
        raise Conflict(ALREADY_CLOSED)
    return audit


def _find_copy(code: str) -> BookCopy | None:
    """The school's copy with this barcode, or else with this accession number."""
    code = collapse_whitespace(code)
    copies = BookCopy.objects.alive().select_related("book_title")
    by_barcode = copies.filter(barcode__iexact=code).first()
    return by_barcode or copies.filter(accession_no__iexact=code).first()


@transaction.atomic
def scan_copy(
    *, audit_id: UUID, code: str, reachable: QuerySet[Any], actor_id: UUID
) -> tuple[StockAuditScan, bool]:
    """Record that a copy is on the shelf. A repeated scan returns the first one.

    A copy outside `reachable` reads as unknown.
    """
    audit = _lock_open_audit(audit_id)
    copy = _find_copy(code)
    # Checked last: a filter on the lookup would let another copy's number match instead.
    if copy is None or not reachable.filter(pk=copy.pk).exists():
        raise ValidationError({"code": [UNKNOWN_CODE]})
    scan, created = StockAuditScan.objects.get_or_create(
        stock_audit=audit,
        book_copy=copy,
        defaults={
            "tenant_id": audit.tenant_id,
            "scanned_at": timezone.now(),
            "created_by": actor_id,
            "updated_by": actor_id,
        },
    )
    scan.book_copy = copy
    return scan, created


def _scope(audit: StockAudit) -> tuple[Q, Q]:
    """Two filters: the copies an audit expects, and the copies it is unexpected to scan.

    A campus audit neither expects the copies every campus shares nor finds them out of place.
    """
    expected = ~Q(status__in=NOT_HELD_STATUSES)
    # A scanned copy that is still issued was returned without being recorded.
    out_of_place = Q(status__in=(*NOT_HELD_STATUSES, CopyStatus.ISSUED))
    if audit.campus_id is not None:
        expected &= Q(campus_id=audit.campus_id)
        out_of_place |= Q(campus_id__isnull=False) & ~Q(campus_id=audit.campus_id)
    if audit.book_category_id is not None:
        in_category = Q(book_title__book_category_id__in=subtree_ids(audit.book_category_id))
        expected &= in_category
        out_of_place |= ~in_category
    return expected, out_of_place


def _live_filters(audit: StockAudit, expected: Q, out_of_place: Q) -> dict[str, Q]:
    scanned = Q(
        Exists(StockAuditScan.objects.filter(stock_audit=audit, book_copy_id=OuterRef("pk")))
    )
    on_loan = Q(status=CopyStatus.ISSUED)
    return {
        StockAuditDifference.MISSING.value: expected & ~scanned & ~on_loan,
        StockAuditDifference.UNEXPECTED.value: scanned & out_of_place,
        StockAuditDifference.ON_LOAN.value: expected & ~scanned & on_loan,
    }


def difference_filters(audit: StockAudit) -> dict[str, Q]:
    """A `BookCopy` filter per kind of difference: as things are now, or as they were at close."""
    if audit.status == StockAuditStatus.CLOSED:
        return {kind: Q(pk__in=audit.findings[kind]) for kind in StockAuditDifference.values}
    return _live_filters(audit, *_scope(audit))


def _classify(audit: StockAudit) -> tuple[dict[str, list[UUID]], int]:
    """The copies in each list, and how many copies the audit expects.

    One query: with one per list, a copy issued in between would be both missing and on loan.
    """
    expected, out_of_place = _scope(audit)
    kinds = [
        When(match, then=Value(kind))
        for kind, match in _live_filters(audit, expected, out_of_place).items()
    ]
    copies: QuerySet[Any] = BookCopy.objects.alive().annotate(
        kind=Case(*kinds, default=Value(""), output_field=CharField()),
        is_expected=Case(
            When(expected, then=Value(True)), default=Value(False), output_field=BooleanField()
        ),
    )
    findings: dict[str, list[UUID]] = {kind: [] for kind in StockAuditDifference.values}
    expected_count = 0
    rows = copies.exclude(kind="", is_expected=False).values_list("pk", "kind", "is_expected")
    for pk, kind, is_expected in rows:
        expected_count += is_expected
        if kind:
            findings[kind].append(pk)
    return findings, expected_count


@transaction.atomic
def close_audit(
    *,
    audit_id: UUID,
    mark_lost_ids: Sequence[UUID],
    mark_withdrawn_ids: Sequence[UUID],
    actor_id: UUID,
) -> StockAudit:
    """End an audit, keep its result, and mark the chosen missing copies lost or withdrawn."""
    audit = _lock_open_audit(audit_id)
    # Evaluated for its locks, in key order: a copy cannot be issued or returned from here on.
    listed = {
        copy.pk: copy
        for copy in BookCopy.objects.alive()
        .select_for_update()
        .filter(pk__in=[*mark_lost_ids, *mark_withdrawn_ids])
        .order_by("pk")
    }
    findings, expected_count = _classify(audit)
    _assert_missing(
        {"mark_lost_ids": mark_lost_ids, "mark_withdrawn_ids": mark_withdrawn_ids},
        audit=audit,
        listed=listed,
        missing=set(findings[StockAuditDifference.MISSING]),
    )

    now = timezone.now()
    audit.summary = {
        "expected": expected_count,
        "scanned": StockAuditScan.objects.filter(stock_audit=audit).count(),
        **{kind: len(ids) for kind, ids in findings.items()},
        "marked_lost": len(mark_lost_ids),
        "marked_withdrawn": len(mark_withdrawn_ids),
    }
    audit.findings = {kind: [str(pk) for pk in ids] for kind, ids in findings.items()}
    audit.status = StockAuditStatus.CLOSED
    audit.closed_at = now
    audit.closed_by_id = actor_id
    audit.updated_by = actor_id
    audit.save(
        update_fields=[
            "summary",
            "findings",
            "status",
            "closed_at",
            "closed_by",
            "updated_by",
            "updated_at",
        ]
    )

    _lock_titles(listed.values())
    for status, copy_ids in (
        (CopyStatus.LOST, mark_lost_ids),
        (CopyStatus.WITHDRAWN, mark_withdrawn_ids),
    ):
        for copy_id in copy_ids:
            _mark(listed[copy_id], status=status, audit=audit, actor_id=actor_id)
    return audit


def _assert_missing(
    marks: Mapping[str, Sequence[UUID]],
    *,
    audit: StockAudit,
    listed: Mapping[UUID, BookCopy],
    missing: set[UUID],
) -> None:
    """Refuse a listed copy that was issued, returned, scanned or moved since the page loaded."""
    errors = {}
    for field, copy_ids in marks.items():
        stale = [copy_id for copy_id in copy_ids if copy_id not in missing]
        if not stale:
            continue
        copies = [listed[copy_id] for copy_id in stale if copy_id in listed]
        # A copy of another campus is not named: the caller may not be allowed to see it.
        if audit.campus_id is not None:
            copies = [copy for copy in copies if copy.campus_id == audit.campus_id]
        if len(copies) < len(stale):
            errors[field] = NOT_IN_AUDIT
            continue
        named = ", ".join(copy.accession_no for copy in copies[:MAX_COPIES_NAMED])
        hidden = len(copies) - MAX_COPIES_NAMED
        more = f" and {hidden} more" if hidden > 0 else ""
        errors[field] = f"No longer missing: {named}{more}. Reload the audit and try again."
    if errors:
        raise DomainRuleViolation(errors)


def _lock_titles(copies: Iterable[BookCopy]) -> None:
    """Lock the copies' titles in key order, so two audits closing together cannot deadlock."""
    title_ids = {copy.book_title_id for copy in copies}
    titles = BookTitle.objects.select_for_update().filter(pk__in=title_ids).order_by("pk")
    list(titles.values_list("pk", flat=True))  # evaluated for its locks


def _mark(copy: BookCopy, *, status: str, audit: StockAudit, actor_id: UUID) -> None:
    before = copy.status
    set_copy_status(copy=copy, status=status, actor_id=actor_id)
    record_system_audit(
        copy.tenant_id,
        "update",
        copy,
        context={"status": status, "previous_status": before, "stock_audit_id": audit.pk},
        actor_id=actor_id,
    )


def summaries_for(
    audits: Iterable[StockAudit], user: RbacUser, *keys: str | AnyOf
) -> dict[UUID, dict[str, int] | None]:
    """Each audit's `summary` as `user` may see it under `keys`; None while it is open.

    Without access to every campus, a whole-school audit has none, and a campus audit counts
    only the copies the user may read, as `/differences` lists them. The number of queries does
    not depend on the number of audits.
    """
    audits = list(audits)
    if reaches_whole_school(user, *keys):
        return {audit.pk: audit.summary or None for audit in audits}

    shown = {audit.pk: audit.summary for audit in audits if audit.campus_id and audit.summary}
    summaries: dict[UUID, dict[str, int] | None] = {audit.pk: None for audit in audits}
    if not shown:
        return summaries
    copies = readable_under(BookCopy.objects.alive(), user, *keys, scope=COPY_SCOPE)
    # Read here because a list of audits leaves the column out.
    findings = dict(StockAudit.objects.filter(pk__in=shown).values_list("pk", "findings"))
    found = {pk for lists in findings.values() for ids in lists.values() for pk in ids}
    readable = {str(pk) for pk in copies.filter(pk__in=found).values_list("pk", flat=True)}
    scans: QuerySet[Any] = StockAuditScan.objects.filter(
        stock_audit__in=shown, book_copy__in=copies
    )
    scanned = dict(scans.order_by().values_list("stock_audit_id").annotate(copies=Count("pk")))
    for audit_id, summary in shown.items():
        lists = findings[audit_id]
        summaries[audit_id] = {
            **summary,
            "scanned": scanned.get(audit_id, 0),
            **{kind: len(readable.intersection(ids)) for kind, ids in lists.items()},
        }
    return summaries
