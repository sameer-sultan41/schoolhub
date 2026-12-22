"""Notification triggers and platform default templates (certificates-documents.md §12).

`certificates.request-received` tells the office that a student or guardian asked for a
certificate. It goes only to staff who can open that document and prepare it.
"""

from __future__ import annotations

import logging
import uuid

from apps.certificates_documents.documents.services import GENERATE_KEY, VIEW_KEY
from apps.certificates_documents.models import GeneratedDocument
from core.notifications.catalog import registry as catalog
from core.notifications.models import NotificationCategory, NotificationChannel
from core.notifications.services import Recipient, notify
from core.notifications.templates import registry as templates
from core.rbac.permissions import holders_of_permission, holds_key_for, is_restricted_principal

logger = logging.getLogger(__name__)

REQUEST_RECEIVED = "certificates.request-received"
DOCUMENT_SOURCE = "generated_document"

_REQUEST_VARS = {"student_name", "certificate_name"}

catalog.register(
    REQUEST_RECEIVED,
    template_code=REQUEST_RECEIVED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_REQUEST_VARS,
    description="A student or guardian asked for a certificate.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        REQUEST_RECEIVED,
        channel=_channel,
        subject="New certificate request",
        body="{{ certificate_name }} was requested for {{ student_name }}.",
        variables=_REQUEST_VARS,
    )


def notify_request_received(document: GeneratedDocument) -> int:
    """Tell the office; returns how many were told. Call it inside the request's transaction."""
    student = document.student
    recipients = [Recipient(user_id=user_id) for user_id in _office_of(document)]
    if student is None or not recipients:
        logger.warning("nobody in the office can be told of certificate request %s", document.pk)
        return 0
    notify(
        REQUEST_RECEIVED,
        tenant_id=document.tenant_id,
        recipients=recipients,
        context={
            "student_name": student.full_name,
            "certificate_name": document.document_template.name,
        },
        source_type=DOCUMENT_SOURCE,
        source_id=document.pk,
    )
    return len(recipients)


def _office_of(document: GeneratedDocument) -> list[uuid.UUID]:
    """Staff whose view and generate keys both reach this document's student."""
    return [
        user.pk
        for user in holders_of_permission(GENERATE_KEY, tenant_id=document.tenant_id)
        if holds_key_for(user, GENERATE_KEY, document)
        and holds_key_for(user, VIEW_KEY, document)
        # Staff endpoints refuse a student or guardian whatever keys they hold.
        and not is_restricted_principal(user)
    ]
