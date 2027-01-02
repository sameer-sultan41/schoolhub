"""Business rules for `/student-promotions` — academics.md §6, §7, §11.

Views stay thin: everything here is a rule from the module doc's sub-features
(§6), workflows (§7) and validations (§11). Keeping it out of serializers means
the same rules apply to the API, the bulk importer and the Celery jobs — the
layering student_management and staff_management already use.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from django.db import transaction
from django.db.models import QuerySet
from django.http import Http404
from django.utils import timezone
from rest_framework.exceptions import APIException

from apps.academics import notifications
from apps.academics.models import PromotionDecision, PromotionStatus, StudentPromotion
from apps.school_organization.models import AcademicSession, Class, Section
from apps.school_organization.services import assert_session_writable
from apps.student_management.models import EnrollmentStatus, StudentEnrollment
from core.api.exceptions import Conflict, DomainRuleViolation
from core.rbac.permissions import AnyOf, RbacUser, ScopeKwargs, scope_queryset

logger = logging.getLogger(__name__)

# What a student's failure line says when the cause is not an API error (see `failure_message`).
GENERIC_FAILURE_MESSAGE = "Unexpected error; see the server log."

# §12's "promotion batch pending approval" goes to the `principal`; the key is
# what the endpoint actually gates on, so it is what the fan-out resolves.
PROMOTION_APPROVAL_KEY = "academics.promotion.approve"

# Both promotion viewsets' record-scope settings, declared once: each sets its `scope_*`
# attributes from these, and `assert_batch_in_scope` reads them. A promotion row and an
# enrollment both reach the student's campus through `student`.
PROMOTION_SCOPE: ScopeKwargs = {
    "own_field": None,
    "campus_field": "student__campus_id",
    "campus_allows_null": False,
}

BATCH_OUT_OF_SCOPE_MESSAGE = (
    "This batch includes students outside your record scope for this action. "
    "Someone whose scope covers every student in it must do this."
)
# Creation's answer when the actor can read none of the students: no view key at all, or
# one scoped elsewhere. Unlike the message above, it does not claim a partial reach.
BATCH_UNREADABLE_MESSAGE = (
    "You cannot view the students this batch covers, so you cannot act on it. "
    "Someone who can view and act on every student in it must do this."
)


@dataclass(frozen=True)
class Proposal:
    decision: str
    to_class: Class | None = None
    #: Why it is undecided, as codes and names the dashboard words; empty otherwise.
    undecided_basis: dict[str, Any] = field(default_factory=dict)


def propose_for_class(from_class: Class) -> Proposal:
    """Up one `level`, graduated at the true top, and otherwise a question for a person.

    An inactive class still counts as a rung: stepping over it would skip a year, and reading
    it as the top would graduate a class that has somewhere to go (ADR-0064).
    """
    above = Class.objects.alive().filter(level__gt=from_class.level).order_by("level").first()
    if above is None:
        return Proposal(PromotionDecision.GRADUATED)
    next_level = from_class.level + 1
    if above.level == next_level and above.is_active:
        return Proposal(PromotionDecision.PROMOTED, above)
    basis: dict[str, Any] = {"next_level": next_level}
    if above.level == next_level:
        basis |= {"undecided_reason": "next_class_inactive", "next_class_name": above.name}
    else:
        basis |= {"undecided_reason": "next_level_missing", "next_class_name": None}
    return Proposal(PromotionDecision.UNDECIDED, undecided_basis=basis)


@transaction.atomic
def create_promotion_batch(
    *,
    from_session: AcademicSession,
    to_session: AcademicSession,
    school_class: Class,
    tenant_id: uuid.UUID,
    actor_id: uuid.UUID,
) -> tuple[uuid.UUID, list[StudentPromotion]]:
    """Propose one decision per actively-enrolled student in `school_class`.

    The proposal is deliberately naive — everyone moves up a level, graduates at
    the top, or is left undecided (`propose_for_class`) — because nothing reads
    the §7.2 inputs (published final results, attendance percentages) yet:
    examinations and attendance have shipped, but proposals do not use them.
    `decision_basis` records that explicitly rather than leaving a reviewer to
    assume a rule ran. Reviewers then adjust drafts, which is the step the
    workflow actually gates on.
    """
    if from_session.pk == to_session.pk:
        raise DomainRuleViolation(
            {"to_academic_session_id": "The target session must differ from the source."}
        )
    assert_session_writable(to_session)

    enrollments = list(
        StudentEnrollment.objects.alive()
        .filter(
            academic_session=from_session,
            school_class=school_class,
            status=EnrollmentStatus.ACTIVE,
        )
        .select_related("student")
    )
    if not enrollments:
        raise DomainRuleViolation(
            {"class_id": "No actively enrolled students in this class for that session."}
        )

    # The friendly path, and only that: this read takes no lock, so two
    # simultaneous creates can both pass it and both insert. What actually holds
    # under the race is `promotions_student_live_once` (models.py, where the
    # reasoning lives), whose IntegrityError reaches the client as the same 409.
    existing = (
        StudentPromotion.objects.alive()
        .filter(
            from_academic_session=from_session,
            to_academic_session=to_session,
            from_class=school_class,
        )
        .exclude(status=PromotionStatus.REVERTED)
        .exists()
    )
    if existing:
        raise Conflict("A promotion batch already exists for this class and session pair.")

    proposal = propose_for_class(school_class)
    target = proposal.to_class
    batch_id = uuid.uuid4()
    basis = {
        "rule": "level+1",
        "results_available": False,
        "attendance_available": False,
        "note": (
            "Proposed from class level alone. Result and attendance inputs "
            "(academics.md §7.2) arrive with the examinations and attendance modules."
        ),
        # The proposal as made, which the row's own editable `decision`/`to_class_id`
        # are later compared against at submit. `proposed_to_class_id` is always
        # present, None when graduating or undecided, so a missing key means a pre-recording row.
        "proposed_decision": proposal.decision,
        "proposed_to_class_id": str(target.pk) if target is not None else None,
        **proposal.undecided_basis,
    }

    rows = [
        StudentPromotion(
            tenant_id=tenant_id,
            batch_id=batch_id,
            student=enrollment.student,
            from_enrollment=enrollment,
            from_academic_session=from_session,
            to_academic_session=to_session,
            from_class=school_class,
            to_class=target,
            decision=proposal.decision,
            decision_basis=basis,
            status=PromotionStatus.DRAFT,
            created_by=actor_id,
            updated_by=actor_id,
        )
        for enrollment in enrollments
    ]
    StudentPromotion.objects.bulk_create(rows, batch_size=500)
    return batch_id, rows


def assert_batch_in_scope(
    rows: QuerySet[Any],
    *,
    user: RbacUser,
    read_permission: str | AnyOf | None,
    permission: str | AnyOf,
    hide_unreadable: bool = True,
) -> None:
    """Every student a batch covers must be in `user`'s scope for `permission` (plan, ruling 10).

    A batch belongs to a class, and classes have no campus, so one batch can hold students
    of several campuses, and an action on it moves every row. So each row must be readable
    under `read_permission` and then reachable under `permission`: the two chained
    `scope_queryset` calls the viewset mixin makes for a detail write (ADR-0031 decision 3),
    over `PROMOTION_SCOPE`. `read_permission` is the viewset's `scope_read_declaration()`,
    None only for an action that class exempts.

    All in scope costs two counts. Otherwise a batch of which no row is readable is a 404,
    like an unknown id (`hide_unreadable`), and one that is readable but not wholly in scope
    is a 422. Creation passes `hide_unreadable=False` over the rows it has just written: it
    names a class, which every campus may read, so an unreadable batch is a 422 there too.
    An empty `rows` is an unknown batch id, so it is a 404 here when `hide_unreadable`, and
    a new batch action cannot answer 200 for one by calling a service that does not 404.
    """
    total = rows.count()
    if total == 0:
        if hide_unreadable:
            raise Http404("No such promotion batch.")
        return
    readable = (
        rows
        if read_permission is None
        else scope_queryset(rows, user, permission=read_permission, **PROMOTION_SCOPE)
    )
    reachable = scope_queryset(readable, user, permission=permission, **PROMOTION_SCOPE)
    if reachable.count() == total:
        return
    if readable.exists():
        raise DomainRuleViolation({"non_field": BATCH_OUT_OF_SCOPE_MESSAGE})
    if hide_unreadable:
        raise Http404("No such promotion batch.")
    raise DomainRuleViolation({"non_field": BATCH_UNREADABLE_MESSAGE})


def batch_queryset(batch_id: uuid.UUID, *, for_update: bool = False):
    """The rows of one batch. `for_update` locks them until the transaction ends.

    Opt-in rather than always-on: the read paths (`retrieve`, the execute
    snapshot) have no business taking a row lock over a whole class, and
    `select_for_update` outside a transaction is an error rather than a no-op.
    """
    rows = StudentPromotion.objects.alive().filter(batch_id=batch_id)
    return rows.select_for_update() if for_update else rows


def assert_batch_in_status(*, batch_id: uuid.UUID, expected: str) -> list[StudentPromotion]:
    """Read a batch under a row lock and require every row to be in `expected`.

    The lock is half the check. Every caller is `@transaction.atomic`, so holding
    the rows until commit is what stops a simultaneous `:approve` and `:reject`
    from each passing this check and each writing — which would leave
    `status=rejected` alongside a populated `approved_by`, a state
    `promotions_approval_fields_together` does not forbid because it only
    couples `approved_by` with `approved_at`. `_transition` restates the status
    in the UPDATE's own WHERE as the second layer.
    """
    rows = list(batch_queryset(batch_id, for_update=True))
    if not rows:
        # 404, not 422: a batch id names a resource, and an id belonging to
        # another tenant must be indistinguishable from one that never existed
        # (AGENTS.md invariant 2). `batch_queryset` is tenant-scoped, so both
        # land here identically.
        raise Http404("No such promotion batch.")
    actual = {row.status for row in rows}
    if actual != {expected}:
        raise Conflict(
            f"This batch is {', '.join(sorted(actual))}; the action requires {expected}."
        )
    return rows


def _assert_target_session_writable(rows: list[StudentPromotion]) -> None:
    """A closed or archived target session takes no new work: submit, approve and execute refuse it.

    Reject and revert only release or undo rows, so they do not call this.
    """
    assert_session_writable(rows[0].to_academic_session)


def _transition(
    batch_id: uuid.UUID,
    *,
    from_status: str | set[str],
    to_status: str,
    actor_id: uuid.UUID,
    expected_rows: int,
    **extra,
) -> int:
    """Move a whole batch from one status to the next, or move nothing at all.

    The `status` in the WHERE is not redundant with the caller's
    `assert_batch_in_status`: the lock that check takes is what prevents the
    interleaving, and this is what keeps the *write* safe if a later refactor
    drops the lock. A short count means someone else moved the batch between the
    check and here, which is a 409 rather than a partially transitioned batch —
    every row of a batch moves together (§7.2).
    """
    statuses = {from_status} if isinstance(from_status, str) else set(from_status)
    updated = (
        batch_queryset(batch_id)
        .filter(status__in=statuses)
        .update(status=to_status, updated_by=actor_id, updated_at=timezone.now(), **extra)
    )
    if updated != expected_rows:
        raise Conflict("This batch changed while the action was running. Reload and try again.")
    return updated


@transaction.atomic
def submit_batch(*, batch_id: uuid.UUID, actor_id: uuid.UUID) -> int:
    rows = assert_batch_in_status(batch_id=batch_id, expected=PromotionStatus.DRAFT)
    _assert_target_session_writable(rows)
    _assert_decisions_complete(rows)
    updated = _transition(
        batch_id,
        from_status=PromotionStatus.DRAFT,
        to_status=PromotionStatus.PENDING_APPROVAL,
        actor_id=actor_id,
        expected_rows=len(rows),
    )
    notify_promotion_pending(rows=rows, tenant_id=rows[0].tenant_id)
    return updated


# from_class_id -> today's proposal, for rows with no recorded one.
_LegacyProposals = dict[uuid.UUID, Proposal]


def _assert_decisions_complete(rows: list[StudentPromotion]) -> None:
    """§11: every student needs a decision, and one deviating from the proposal needs a reason.

    Checked at submit rather than on every draft edit, so a reviewer can work
    through a batch in any order without the form fighting them.
    """
    undecided = sum(row.decision == PromotionDecision.UNDECIDED for row in rows)
    if undecided:
        raise DomainRuleViolation(
            {
                "decision": (
                    "Choose a decision for every student before submitting. "
                    f"Undecided for {undecided} student(s)."
                )
            }
        )
    legacy_proposals: _LegacyProposals = {}
    missing = [
        str(row.student_id)
        for row in rows
        if not row.override_reason and _deviates_from_proposal(row, legacy_proposals)
    ]
    if missing:
        raise DomainRuleViolation(
            {
                "override_reason": (
                    "An override reason is required where the decision or the target class "
                    f"differs from the proposal. Missing for {len(missing)} student(s)."
                )
            }
        )


def _deviates_from_proposal(row: StudentPromotion, legacy_proposals: _LegacyProposals) -> bool:
    current_target = str(row.to_class_id) if row.to_class_id is not None else None
    return (row.decision, current_target) != _recorded_proposal(row, legacy_proposals)


def _recorded_proposal(
    row: StudentPromotion, legacy_proposals: _LegacyProposals
) -> tuple[str, str | None]:
    """The decision and class proposed at creation, read from the record and not from the row.

    Deriving them from the row's current `to_class_id` let a reviewer clear the target,
    flip to `graduated`, and have that edit define the proposal it was checked against.
    A legacy row has no record, so it gets today's proposal (one lookup per class).
    """
    basis = row.decision_basis or {}
    if "proposed_decision" in basis and "proposed_to_class_id" in basis:
        return basis["proposed_decision"], basis["proposed_to_class_id"]
    if row.from_class_id not in legacy_proposals:
        legacy_proposals[row.from_class_id] = propose_for_class(row.from_class)
    proposal = legacy_proposals[row.from_class_id]
    return proposal.decision, str(proposal.to_class.pk) if proposal.to_class else None


def assert_retention_keeps_the_class(
    *, decision: str | None, from_class_id: uuid.UUID | None, to_class_id: uuid.UUID | None
) -> None:
    """§6: "retained students re-enroll in the same class next session".

    Retention is the one decision whose target class is not a choice — it is
    dictated by where the student already is, and a `retained` row pointing at
    another class is a promotion wearing the wrong label: the source enrollment
    closes as `retained` while the new one lands a level up, and nothing
    downstream would ever question it.

    A plain function over three ids rather than a check on a row, because both
    gates that need it hold different things: the serializer has a half-applied
    payload over an instance, and `_execute_one` has the row. Living here rather
    than only in the serializer is what makes it hold for the importer and any
    later job that writes a decision.
    """
    if decision != PromotionDecision.RETAINED or to_class_id is None:
        return
    if to_class_id != from_class_id:
        raise DomainRuleViolation(
            {"to_class_id": "A retained student re-enrolls in the same class they were in."}
        )


@transaction.atomic
def approve_batch(*, batch_id: uuid.UUID, actor_id: uuid.UUID) -> int:
    """§7.2 / RBAC §2.4: the approver may not be the preparer.

    Checked against `created_by` on the rows themselves rather than an audit
    lookup, because that is the field that records who actually prepared them
    and it cannot drift from the batch.
    """
    rows = assert_batch_in_status(batch_id=batch_id, expected=PromotionStatus.PENDING_APPROVAL)
    _assert_target_session_writable(rows)

    preparers = {row.created_by for row in rows if row.created_by}
    if preparers == {actor_id}:
        raise DomainRuleViolation(
            {
                "non_field": (
                    "You prepared this batch, so you cannot approve it. Segregation of duties "
                    "requires a different approver."
                )
            }
        )

    updated = _transition(
        batch_id,
        from_status=PromotionStatus.PENDING_APPROVAL,
        to_status=PromotionStatus.APPROVED,
        actor_id=actor_id,
        expected_rows=len(rows),
        approved_by=actor_id,
        approved_at=timezone.now(),
    )
    notify_promotion_outcome(rows=rows, outcome="approved", tenant_id=rows[0].tenant_id)
    return updated


@transaction.atomic
def reject_batch(*, batch_id: uuid.UUID, actor_id: uuid.UUID) -> int:
    """Send a batch back to draft. Not a terminal state — §7.2's `rejected` edge
    returns to the reviewer, who adjusts and resubmits."""
    rows = assert_batch_in_status(batch_id=batch_id, expected=PromotionStatus.PENDING_APPROVAL)
    updated = _transition(
        batch_id,
        from_status=PromotionStatus.PENDING_APPROVAL,
        to_status=PromotionStatus.DRAFT,
        actor_id=actor_id,
        expected_rows=len(rows),
    )
    notify_promotion_outcome(rows=rows, outcome="returned to draft", tenant_id=rows[0].tenant_id)
    return updated


@transaction.atomic
def revert_batch(*, batch_id: uuid.UUID, actor_id: uuid.UUID) -> int:
    """§7.2: revert is allowed only before downstream activity exists.

    "Downstream" can only mean the enrollments this batch created, because no
    other module that could reference them exists yet. That is a real limit, not
    a complete check. When attendance and examinations land, this predicate must
    grow to consult them.

    An executed graduation is undone: the enrollment reopens and the student is current. A
    closed source session refuses that (422), and so does a graduate who came back since (409).
    """
    from apps.student_management.services import undo_graduations

    rows = list(batch_queryset(batch_id, for_update=True))
    if not rows:
        raise Http404("No such promotion batch.")

    statuses = {row.status for row in rows}
    if statuses == {PromotionStatus.REVERTED}:
        raise Conflict("This batch is already reverted.")

    if PromotionStatus.EXECUTED in statuses:
        graduated_at = {
            row.student_id: row.executed_at or row.updated_at
            for row in rows
            if row.status == PromotionStatus.EXECUTED
            and row.decision == PromotionDecision.GRADUATED
        }
        # A graduation creates no enrollment; `undo_graduations` looks for later ones.
        created = StudentEnrollment.objects.alive().filter(
            student_id__in=[row.student_id for row in rows if row.student_id not in graduated_at],
            academic_session_id=rows[0].to_academic_session_id,
        )
        if created.exists():
            raise Conflict(
                "This batch has already created next-session enrollments. Withdraw or "
                "transfer those enrollments before reverting."
            )
        undo_graduations(
            graduated_at=graduated_at,
            batch_id=batch_id,
            academic_session=rows[0].from_academic_session,
            actor_id=actor_id,
            tenant_id=rows[0].tenant_id,
        )

    # Reverting is reachable from four states, so the guard is the set actually
    # observed under the lock rather than one named status.
    return _transition(
        batch_id,
        from_status=statuses,
        to_status=PromotionStatus.REVERTED,
        actor_id=actor_id,
        expected_rows=len(rows),
    )


def _assert_executable(statuses: set[str]) -> None:
    if not statuses:
        # 404 for the same reason `assert_batch_in_status` gives one.
        raise Http404("No such promotion batch.")
    if statuses - {PromotionStatus.APPROVED, PromotionStatus.EXECUTED}:
        raise Conflict("Only an approved batch can be executed.")


def assert_batch_executable(*, batch_id: uuid.UUID) -> None:
    """The preconditions an `:execute` caller is entitled to hear synchronously.

    `:execute` answers `202` and does the work on a worker, so without this the
    only thing separating "queued" from "you asked to execute a draft batch" is
    a job that fails out of band minutes later. Whether a batch is executable at
    all is knowable at request time and does not need a queue to decide, so it
    is decided here and the client keeps the 404/409 the endpoint always gave.
    `execute_batch` re-checks under the worker's own read — this is a courtesy,
    never the guarantee.
    """
    rows = list(batch_queryset(batch_id).select_related("to_academic_session"))
    _assert_executable({row.status for row in rows})
    # A closed target session would fail every student in the job; say so up front instead.
    _assert_target_session_writable(rows)


def execute_batch(
    *,
    batch_id: uuid.UUID,
    tenant_id: uuid.UUID,
    actor_id: uuid.UUID,
    on_progress: Callable[[int], None] | None = None,
) -> dict:
    """Create next-session enrollments for an approved batch. Idempotent.

    Not `@transaction.atomic` around the whole batch, deliberately: this runs as
    a Celery job over potentially hundreds of students, and one student failing
    a prerequisite (§11 requires a guardian and an emergency contact to enroll)
    must not discard the rest. Each student commits or fails on its own and the
    per-student outcome is reported, which is what §7.2's "per-student result
    report" means.

    That per-student commit is the reason `apps/academics/tasks.py` exists and
    the endpoint returns `202`. The `tenant_atomic` each student opens is only a
    real, committing transaction when nothing else has one open; called inside a
    DRF request it nests as a savepoint under `ATOMIC_REQUESTS`, so the isolation
    survives but every row lock is held until the response is rendered and a
    class of hundreds gets no visible progress before the gateway gives up.

    Re-execution is a no-op per row (§11: "re-execution attempts are no-ops"),
    which is what makes the `Idempotency-Key` on the endpoint meaningful beyond
    the 24h replay window.
    """
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(tenant_id):
        rows = list(
            batch_queryset(batch_id).select_related(
                "student",
                "from_enrollment",
                "from_academic_session",
                "to_academic_session",
                "to_class",
            )
        )
    _assert_executable({row.status for row in rows})

    report: dict[str, list] = {"enrolled": [], "graduated": [], "skipped": [], "failed": []}

    for index, row in enumerate(rows, start=1):
        if row.status == PromotionStatus.EXECUTED:
            report["skipped"].append(
                {"student_id": str(row.student_id), "reason": "already executed"}
            )
        else:
            try:
                _execute_one(row=row, tenant_id=tenant_id, actor_id=actor_id, report=report)
            except Exception as exc:
                # One student's failure must not fail the batch.
                if isinstance(exc, APIException):
                    logger.warning("promotion execution failed for student %s", row.student_id)
                else:
                    logger.exception("promotion execution failed for student %s", row.student_id)
                report["failed"].append(
                    {"student_id": str(row.student_id), "error": failure_message(exc)}
                )
        if on_progress is not None:
            on_progress(round(index / len(rows) * 100))

    return report


def _detail_messages(detail) -> list[str]:
    """The plain messages in a DRF `detail`: a string, or a list or dict of them."""
    if isinstance(detail, dict):
        return [message for value in detail.values() for message in _detail_messages(value)]
    if isinstance(detail, list | tuple):
        return [message for item in detail for message in _detail_messages(item)]
    return [str(detail)]


def failure_message(exc: Exception) -> str:
    """A failed student's report line: an API error's own message, and nothing else.

    Any other exception (a database error, a bug) can carry SQL or row data, which must not
    reach the user-facing job result, so it is replaced by a generic line and logged instead.
    """
    if isinstance(exc, APIException):
        messages = _detail_messages(exc.detail)
        if messages:
            return " ".join(messages)
    return GENERIC_FAILURE_MESSAGE


def _execute_one(*, row: StudentPromotion, tenant_id: uuid.UUID, actor_id: uuid.UUID, report: dict):
    from apps.student_management.services import (
        close_graduated_portal_accounts,
        enroll_student,
        lock_student,
        record_graduation,
    )
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(tenant_id):
        # `execute_batch` iterates a snapshot read before the loop, deliberately
        # (its docstring says why the batch is not one transaction), so by the
        # time this row is reached a concurrent `:revert` may already have moved
        # it. Re-reading it under a lock here narrows that window to the single
        # row about to be written, without giving up the per-student isolation
        # the snapshot buys.
        current = (
            StudentPromotion.objects.alive()
            .select_for_update()
            .filter(pk=row.pk)
            .values_list("status", flat=True)
            .first()
        )
        if current != PromotionStatus.APPROVED:
            report["skipped"].append(
                {
                    "student_id": str(row.student_id),
                    "reason": (
                        f"no longer approved ({current})" if current else "no longer in the batch"
                    ),
                }
            )
            return

        # Student before enrollment, the order a withdrawal takes them in.
        student = lock_student(row.student_id)
        if student is None:
            raise DomainRuleViolation({"student_id": "This student's record no longer exists."})
        # The enrollment can end after the batch was approved (a withdrawal or transfer);
        # closing it would then match nothing, and the student would still be enrolled onward.
        source_status = (
            StudentEnrollment.objects.alive()
            .select_for_update()
            .filter(pk=row.from_enrollment_id)
            .values_list("status", flat=True)
            .first()
        )
        if source_status != EnrollmentStatus.ACTIVE:
            raise DomainRuleViolation(
                {"from_enrollment_id": "The student's enrollment in the source class has ended."}
            )

        if row.decision == PromotionDecision.UNDECIDED:
            raise DomainRuleViolation({"decision": "Choose a decision for this student."})

        if row.decision == PromotionDecision.GRADUATED:
            _close_source_enrollment(row, EnrollmentStatus.GRADUATED, actor_id)
            record_graduation(student=student, actor_id=actor_id)
            # A graduate's portal account, and a guardian's with no other enrolled child,
            # ends with the enrollment (ADR-0033).
            close_graduated_portal_accounts(student_id=row.student_id, actor_id=actor_id)
            _mark_executed(row, actor_id)
            report["graduated"].append({"student_id": str(row.student_id)})
            return

        assert_retention_keeps_the_class(
            decision=row.decision, from_class_id=row.from_class_id, to_class_id=row.to_class_id
        )

        if row.to_section_id is None:
            raise DomainRuleViolation(
                {"to_section_id": "Assign a target section before executing this batch."}
            )

        enroll_student(
            student=row.student,
            academic_session=row.to_academic_session,
            school_class=row.to_class,
            section=Section.objects.alive().get(pk=row.to_section_id),
            enrollment_date=row.to_academic_session.start_date,
            actor_id=actor_id,
            tenant_id=tenant_id,
        )
        closing = (
            EnrollmentStatus.RETAINED
            if row.decision == PromotionDecision.RETAINED
            else EnrollmentStatus.PROMOTED
        )
        _close_source_enrollment(row, closing, actor_id)
        _mark_executed(row, actor_id)
        report["enrolled"].append({"student_id": str(row.student_id)})


def _close_source_enrollment(row: StudentPromotion, status: str, actor_id: uuid.UUID) -> None:
    """The enrollment ends with its session, whenever the batch runs."""
    StudentEnrollment.objects.alive().filter(
        pk=row.from_enrollment_id, status=EnrollmentStatus.ACTIVE
    ).update(
        status=status,
        end_date=row.from_academic_session.end_date,
        updated_by=actor_id,
        updated_at=timezone.now(),
    )


def _mark_executed(row: StudentPromotion, actor_id: uuid.UUID) -> None:
    now = timezone.now()
    StudentPromotion.objects.alive().filter(pk=row.pk).update(
        status=PromotionStatus.EXECUTED, executed_at=now, updated_by=actor_id, updated_at=now
    )


# ---------------------------------------------------------------------------
# Notifications (academics.md §12)
# ---------------------------------------------------------------------------


def _promotion_approvers(tenant_id: uuid.UUID) -> set[uuid.UUID]:
    """Everyone in this tenant who holds `academics.promotion.approve`.

    §12 addresses this to the `principal`, but a role is only ever a bundle of
    permission keys (auth-and-rbac.md) — a school that moved approval onto a
    custom role would otherwise be told nothing.
    """
    from core.rbac.permissions import holders_of_permission

    return set(
        holders_of_permission(PROMOTION_APPROVAL_KEY, tenant_id=tenant_id).values_list(
            "pk", flat=True
        )
    )


def notify_promotion_pending(*, rows: list[StudentPromotion], tenant_id: uuid.UUID) -> None:
    """§12: a submitted batch tells the people who can approve it.

    Same shape as `notify_allocation_changed` in
    `apps.academics.teacher_allocations.services` — recipients resolved to a
    set, nothing sent when it is empty, and the send savepointed and swallowed
    so a template or transport
    fault cannot undo a transition that already happened.
    """
    from core.notifications.services import Recipient, notify

    # Preparers are subtracted rather than merely redundant: `approve_batch`
    # refuses an approver who prepared the batch, so asking them to approve it
    # would be an instruction the API is going to reject.
    preparers = {row.created_by for row in rows if row.created_by}
    recipients = _promotion_approvers(tenant_id) - preparers
    if not recipients:
        return

    batch = rows[0]
    try:
        with transaction.atomic():
            notify(
                notifications.PROMOTION_PENDING,
                tenant_id=tenant_id,
                recipients=[Recipient(user_id=user_id) for user_id in sorted(recipients)],
                context={
                    "class.name": batch.from_class.name,
                    "student.count": len(rows),
                    "session.name": batch.to_academic_session.name,
                },
                source_type="student_promotion_batch",
                source_id=batch.batch_id,
            )
    except Exception:
        logger.exception("promotion-pending notification failed for batch %s", batch.batch_id)


def notify_promotion_outcome(
    *, rows: list[StudentPromotion], outcome: str, tenant_id: uuid.UUID
) -> None:
    """The approval decision, told back to whoever prepared the batch.

    `created_by` is the same field `approve_batch` segregates duties against, so
    the recipient cannot drift from the batch. See notifications.py's header for
    why this trigger reads as a batch outcome rather than §12's per-student note
    to guardians.
    """
    from core.notifications.services import Recipient, notify

    recipients = {row.created_by for row in rows if row.created_by}
    if not recipients:
        return

    batch = rows[0]
    try:
        with transaction.atomic():
            notify(
                notifications.PROMOTION_OUTCOME,
                tenant_id=tenant_id,
                recipients=[Recipient(user_id=user_id) for user_id in sorted(recipients)],
                context={
                    "class.name": batch.from_class.name,
                    "student.count": len(rows),
                    "decision": outcome,
                    "session.name": batch.to_academic_session.name,
                },
                source_type="student_promotion_batch",
                source_id=batch.batch_id,
            )
    except Exception:
        logger.exception("promotion-outcome notification failed for batch %s", batch.batch_id)
