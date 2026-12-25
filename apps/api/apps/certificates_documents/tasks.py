"""Celery tasks for certificates-documents.

`TenantAwareTask` binds only the Python-side tenant, so every database step opens
`tenant_atomic` (tenancy.md §8).
"""

from __future__ import annotations

from typing import TYPE_CHECKING
from uuid import UUID

from celery import shared_task

from core.tenancy.tasks import TenantAwareTask

if TYPE_CHECKING:
    from apps.certificates_documents.models import DocumentStatus, GeneratedDocument


@shared_task(base=TenantAwareTask)
def notify_certificate_requested(*, tenant_id: str, document_id: str) -> None:
    """Tell the office about a portal request, unless the office was told or it is no longer open.

    Finding who to tell runs scope checks for every key holder, too much for the family's request.
    """
    from apps.certificates_documents import notifications
    from apps.certificates_documents.models import DocumentStatus
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(UUID(tenant_id)):
        document = _locked(document_id, DocumentStatus.DRAFT)
        if document is not None and not notifications.already_notified(document):
            notifications.notify_request_received(document)


@shared_task(base=TenantAwareTask)
def notify_certificate_approvers(*, tenant_id: str, document_id: str) -> None:
    """Tell whoever can decide the document's current step, read now and not when it was queued.

    A person is told once each time the step is assigned: a second delivery tells nobody twice, and
    a new assignee is told even if they were told before the step was theirs alone.
    """
    from django.db.models import prefetch_related_objects

    from apps.certificates_documents import notifications
    from apps.certificates_documents.approvals.eligibility import alive_approvals, current_step
    from apps.certificates_documents.models import DocumentStatus
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(UUID(tenant_id)):
        document = _locked(document_id, DocumentStatus.PENDING_APPROVAL)
        if document is None:
            return
        # One read of the steps for every candidate approver.
        prefetch_related_objects([document], alive_approvals())
        step = current_step(document)
        if step is not None:
            notifications.notify_step_waiting(step, document)


@shared_task(base=TenantAwareTask)
def notify_certificate_rejected(*, tenant_id: str, document_id: str) -> None:
    """Tell a rejected document's preparers and requester, once."""
    from apps.certificates_documents import notifications
    from apps.certificates_documents.models import DocumentStatus
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(UUID(tenant_id)):
        document = _locked(document_id, DocumentStatus.REJECTED)
        if document is not None and not notifications.already_notified(
            document, notifications.REJECTED
        ):
            notifications.notify_rejected(document)


def _locked(document_id: str, status: DocumentStatus) -> GeneratedDocument | None:
    """The document while it has ``status``, locked: a second delivery of a task waits here, then
    sees the first one's notice."""
    from apps.certificates_documents.models import GeneratedDocument

    return (
        GeneratedDocument.objects.alive()
        .select_for_update(of=("self",))
        .select_related("student", "staff", "document_template")
        .filter(pk=document_id, status=status)
        .first()
    )
