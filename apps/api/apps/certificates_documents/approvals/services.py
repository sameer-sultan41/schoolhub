"""Submitting a document, deciding its steps one at a time, and moving a stuck step.

Every write locks the document row, then reads its status and steps under that lock.
"""

from __future__ import annotations

import copy
import logging
import uuid
from collections.abc import Callable, Iterable
from typing import Any, NamedTuple

from django.db import transaction
from django.db.models import Exists, OuterRef, Q, QuerySet, prefetch_related_objects
from django.utils import timezone
from rest_framework.exceptions import APIException

from apps.certificates_documents.approvals import steps
from apps.certificates_documents.approvals.directory import ApproverDirectory
from apps.certificates_documents.approvals.eligibility import (
    NEEDS_SCOPE,
    alive_approvals,
    assignee_refusal,
    current_step,
    decidable_documents,
    step_refusal,
)
from apps.certificates_documents.documents.rules import assert_subject_eligible
from apps.certificates_documents.documents.services import (
    TEMPLATE_NOT_ACTIVE,
    VIEW_KEY,
    Change,
    add_preparer,
    close_open_steps,
    lock_document,
    read_record_again,
)
from apps.certificates_documents.models import (
    ApprovalStepDecision,
    CertificateApproval,
    DocumentStatus,
    DocumentTemplate,
    GeneratedDocument,
    SubjectType,
    TemplateStatus,
)
from apps.certificates_documents.settings.services import certificate_settings
from apps.certificates_documents.tasks import (
    notify_certificate_approvers,
    notify_certificate_rejected,
)
from apps.certificates_documents.templates.services import AUTO_APPROVABLE_CATEGORIES
from core.api.exceptions import Conflict, DomainRuleViolation
from core.approvals.chain import stored_chain
from core.rbac.models import User
from core.rbac.permissions import effective_permission_keys, scope_queryset

logger = logging.getLogger(__name__)

BULK_APPROVE_MAX = 100

_note_length = CertificateApproval._meta.get_field("note").max_length
assert _note_length is not None  # a CharField always has one
MAX_NOTE_LENGTH: int = _note_length

NOT_A_DRAFT = "Only a draft can be submitted for approval."
NOBODY_CAN_APPROVE = "Nobody can approve this document. Ask an administrator to add an approver."
NOT_PENDING = "This document is not waiting for approval."
MOVED_ON = "This document changed since you opened it. Load it again."
REASON_NEEDED = "Say why this document is being rejected."
REJECTED_NOTE = "Closed: the document was rejected."
OWN_DOCUMENT = "You cannot reassign a document about yourself."
PREPARER_CHOOSES = (
    "You prepared this document, so you can reassign it only when nobody else can decide this step."
)
CANNOT_APPROVE = "This person cannot approve certificates."
NOT_DECIDED = "This document could not be decided."

REFUSED = "refused"
NOT_FOUND = "not_found"
FAILED = "failed"


class StepChange(NamedTuple):
    """One document before and after a write to its current step, and that step."""

    before: GeneratedDocument
    after: GeneratedDocument
    step: CertificateApproval


def visible_documents(
    user: User, ids: Iterable[uuid.UUID], *, directory: ApproverDirectory
) -> QuerySet[GeneratedDocument]:
    """Those of ``ids`` that ``user`` may view, or may decide without the view key."""
    base = GeneratedDocument.objects.alive().filter(pk__in=list(ids))
    viewed = None
    if VIEW_KEY in effective_permission_keys(user):
        viewed = scope_queryset(base, user, permission=VIEW_KEY)
        if viewed is base:  # a school-wide view key
            return base
    decidable = decidable_documents(base, user.pk, approver=directory.approver(user.pk))
    visible = Q(pk__in=decidable.values("pk"))
    if viewed is not None:
        visible |= Q(Exists(viewed.filter(pk=OuterRef("pk"))))
    return base.filter(visible)


@transaction.atomic
def submit(document: GeneratedDocument, *, actor_id: uuid.UUID) -> Change:
    """Freeze a draft's values and send it to its first approver, or approve it if it needs none."""
    row = lock_document(document)
    before = copy.copy(row)
    if row.status != DocumentStatus.DRAFT:
        raise DomainRuleViolation({"status": NOT_A_DRAFT})
    template = row.document_template
    if template.status != TemplateStatus.ACTIVE:
        raise DomainRuleViolation({"document_template_id": TEMPLATE_NOT_ACTIVE})
    assert_subject_eligible(template, row.student or row.staff)
    read_record_again(row)
    add_preparer(row, actor_id)
    row.updated_by = actor_id
    if _needs_no_approval(template):
        row.status = DocumentStatus.APPROVED
        row.approved_at = timezone.now()  # `approved_by` stays empty: nobody decided it
    else:
        row.status = DocumentStatus.PENDING_APPROVAL
    row.save(
        update_fields=[
            "status",
            "merge_data",
            "preparer_ids",
            "approved_at",
            "updated_by",
            "updated_at",
        ]
    )
    if row.status == DocumentStatus.PENDING_APPROVAL:
        _create_steps(row, actor_id)
        if steps.advance(row, ApproverDirectory(row.tenant_id)) is None:
            raise DomainRuleViolation({"status": NOBODY_CAN_APPROVE})
        _tell_approvers(row)
    return Change(before, row)


@transaction.atomic
def decide(
    document: GeneratedDocument,
    *,
    actor_id: uuid.UUID,
    level: int,
    approve: bool,
    note: str = "",
    directory: ApproverDirectory | None = None,
) -> StepChange:
    """Decide the current step. Approving the last one approves the document; a rejection is final.

    ``level`` is the step the caller saw; a document that has moved on is a 409 (ADR-0051).
    """
    row, step = _lock_step(document, level)
    before = copy.copy(row)
    directory = directory or ApproverDirectory(row.tenant_id)
    refusal = step_refusal(step, row, actor_id, approver=directory.approver(actor_id))
    if refusal is not None:
        raise DomainRuleViolation({"status": refusal})
    note = note.strip()
    if not approve and not note:
        raise DomainRuleViolation({"reason": REASON_NEEDED})

    now = timezone.now()
    step.decision = ApprovalStepDecision.APPROVED if approve else ApprovalStepDecision.REJECTED
    step.approver_id = actor_id
    step.decided_at = now
    step.note = note
    step.updated_by = actor_id
    step.save(
        update_fields=["decision", "approver_id", "decided_at", "note", "updated_by", "updated_at"]
    )

    row.updated_by = actor_id
    changed = ["status", "updated_by", "updated_at"]
    if not approve:
        row.status = DocumentStatus.REJECTED
        row.rejection_reason = note
        changed.append("rejection_reason")
        close_open_steps(row, REJECTED_NOTE)
        _tell_preparers(row)
    elif steps.advance(row, directory) is None:
        # Any step left was skipped for want of a person; this approval is the human decision.
        row.status = DocumentStatus.APPROVED
        row.approved_by = actor_id
        row.approved_at = now
        changed += ["approved_by", "approved_at"]
    else:
        _tell_approvers(row)
    row.save(update_fields=changed)
    return StepChange(before, row, step)


@transaction.atomic
def reassign(
    document: GeneratedDocument,
    *,
    assignee_user_id: uuid.UUID,
    actor_id: uuid.UUID,
    level: int,
    reason: str = "",
) -> StepChange:
    """Give the current step to one person, who must be able to decide it.

    ``level`` is the step the caller saw, as in `decide`.
    A preparer may only free a stuck step: they must not pick who approves their own work.
    The step's note holds the reason until the decision's own note replaces it.
    """
    row, step = _lock_step(document, level)
    before = copy.copy(row)
    subject = row.student or row.staff
    if subject is not None and subject.user_id == actor_id:
        raise DomainRuleViolation({"assignee_user_id": OWN_DOCUMENT})
    directory = ApproverDirectory(row.tenant_id)
    refusal = assignee_refusal(
        step,
        row,
        directory.approver(assignee_user_id),
        manager_id=steps.manager_user_id(step, row),
    )
    if refusal in (None, NEEDS_SCOPE) and assignee_user_id not in directory.holders:
        refusal = CANNOT_APPROVE  # says nothing about whether the user exists elsewhere
    if refusal is not None:
        raise DomainRuleViolation({"assignee_user_id": refusal})
    if actor_id in row.preparer_ids and steps.can_be_decided(step, row, directory):
        raise DomainRuleViolation({"assignee_user_id": PREPARER_CHOOSES})
    step.assignee_user_id = assignee_user_id
    step.note = reason.strip()
    step.updated_by = actor_id
    step.save(update_fields=["assignee_user_id", "note", "updated_by", "updated_at"])
    _tell_approvers(row)
    return StepChange(before, row, step)


def bulk_approve(
    documents: Iterable[GeneratedDocument],
    *,
    actor_id: uuid.UUID,
    levels: dict[uuid.UUID, int],
    note: str,
    on_approved: Callable[[StepChange], None],
    directory: ApproverDirectory,
) -> dict[uuid.UUID, dict[str, Any]]:
    """Approve each document's current step in its own savepoint; one result per document.

    ``levels`` holds the step the caller saw on each document; a stale one is refused on its own.
    ``on_approved`` runs in the savepoint, so an error it raises undoes the approval. `record_audit`
    raises none: when its row cannot be written, the approval stays.
    """
    outcomes: dict[uuid.UUID, dict[str, Any]] = {}
    # One lock order for every caller, so two overlapping batches cannot deadlock.
    for document in sorted(documents, key=lambda row: row.pk):
        try:
            with transaction.atomic():
                change = decide(
                    document,
                    actor_id=actor_id,
                    level=levels[document.pk],
                    approve=True,
                    note=note,
                    directory=directory,
                )
                on_approved(change)
        except APIException as exc:
            code = str(exc.default_code)
            outcomes[document.pk] = bulk_outcome(document.pk, REFUSED, code, _message(exc))
        except Exception as exc:
            # No message or traceback: a database error can quote the row's merge values.
            logger.exception(
                "bulk approval of document %s failed: %s",
                document.pk,
                type(exc).__name__,
                exc_info=False,
            )
            outcomes[document.pk] = bulk_outcome(document.pk, FAILED, "server_error", NOT_DECIDED)
        else:
            outcomes[document.pk] = bulk_outcome(document.pk, change.after.status)
    return outcomes


def bulk_outcome(
    document_id: uuid.UUID, outcome: str, code: str | None = None, message: str | None = None
) -> dict[str, Any]:
    return {"id": document_id, "outcome": outcome, "code": code, "message": message}


def _lock_step(
    document: GeneratedDocument, level: int
) -> tuple[GeneratedDocument, CertificateApproval]:
    """Lock the document; its current step must still be at ``level``."""
    row = lock_document(document)
    prefetch_related_objects([row], alive_approvals())
    step = current_step(row)
    if step is None:
        raise DomainRuleViolation({"status": NOT_PENDING})
    if step.level != level:
        raise Conflict(MOVED_ON)
    return row, step


def _needs_no_approval(template: DocumentTemplate) -> bool:
    return not template.requires_approval and template.category in AUTO_APPROVABLE_CATEGORIES


def _create_steps(row: GeneratedDocument, actor_id: uuid.UUID) -> None:
    """Copy the template's chain, or the school's; a later edit of either changes nothing here."""
    template = row.document_template
    chain = (
        stored_chain(
            template.approval_chain, allow_reports_to=template.subject_type == SubjectType.STAFF
        )
        or certificate_settings().default_approval_chain
    )
    CertificateApproval.objects.bulk_create(
        CertificateApproval(
            tenant_id=row.tenant_id,
            generated_document=row,
            level=level,
            step_kind=step["kind"],
            assignee_role_id=step.get("role_id"),
            created_by=actor_id,
            updated_by=actor_id,
        )
        for level, step in enumerate(chain, start=1)
    )
    prefetch_related_objects([row], alive_approvals())


def _tell_approvers(row: GeneratedDocument) -> None:
    tenant_id, document_id = str(row.tenant_id), str(row.pk)
    # robust: a queue that is down must not fail a decision that is already saved.
    transaction.on_commit(
        lambda: notify_certificate_approvers.delay(tenant_id=tenant_id, document_id=document_id),
        robust=True,
    )


def _tell_preparers(row: GeneratedDocument) -> None:
    tenant_id, document_id = str(row.tenant_id), str(row.pk)
    transaction.on_commit(
        lambda: notify_certificate_rejected.delay(tenant_id=tenant_id, document_id=document_id),
        robust=True,
    )


def _message(exc: APIException) -> str:
    detail: object = exc.detail
    while isinstance(detail, dict | list) and detail:
        detail = next(iter(detail.values())) if isinstance(detail, dict) else detail[0]
    return str(detail) if detail else str(exc.default_detail)
