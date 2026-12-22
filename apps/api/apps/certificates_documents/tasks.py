"""Celery tasks for certificates-documents.

`TenantAwareTask` binds only the Python-side tenant, so every database step opens
`tenant_atomic` (tenancy.md §8).
"""

from __future__ import annotations

from uuid import UUID

from celery import shared_task

from core.tenancy.tasks import TenantAwareTask


@shared_task(base=TenantAwareTask)
def notify_certificate_requested(*, tenant_id: str, document_id: str) -> None:
    """Tell the office about a portal request, unless the office was told or it is no longer open.

    Finding who to tell runs scope checks for every key holder, too much for the family's request.
    """
    from apps.certificates_documents import notifications
    from apps.certificates_documents.models import DocumentStatus, GeneratedDocument
    from core.tenancy.context import tenant_atomic

    with tenant_atomic(UUID(tenant_id)):
        # The lock makes a second delivery of this task wait, then see the first one's notice.
        document = (
            GeneratedDocument.objects.alive()
            .select_for_update(of=("self",))
            .select_related("student", "document_template")
            .filter(pk=document_id, status=DocumentStatus.DRAFT)
            .first()
        )
        if document is not None and not notifications.already_notified(document):
            notifications.notify_request_received(document)
