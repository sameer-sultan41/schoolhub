"""Notification triggers and platform default templates (certificates-documents.md §12).

`certificates.request-received` tells the office that a student or guardian asked for a
certificate. It goes only to staff who can open that document and prepare it.
`certificates.request-submitted` tells the people who can decide a step that it waits for them.
`certificates.rejected` tells everyone who prepared a document, a portal requester included.
`certificates.issued` tells them, and the student and guardians, that the PDF can be downloaded.
`certificates.revoked` tells the same people that the certificate is no longer valid.
"""

from __future__ import annotations

import logging
import uuid

from apps.certificates_documents.approvals.steps import eligible_user_ids
from apps.certificates_documents.documents.services import GENERATE_KEY, REQUEST_KEY, VIEW_KEY
from apps.certificates_documents.models import (
    CertificateApproval,
    GeneratedDocument,
    IssuedCertificate,
)
from apps.student_management.models import StudentGuardian
from core.notifications.catalog import registry as catalog
from core.notifications.models import Notification, NotificationCategory, NotificationChannel
from core.notifications.services import Recipient, notify
from core.notifications.templates import registry as templates
from core.rbac.models import User
from core.rbac.permissions import (
    holders_of_permission,
    holds_key_for,
    live_restricted_role_assignments,
)

logger = logging.getLogger(__name__)

REQUEST_RECEIVED = "certificates.request-received"
REQUEST_SUBMITTED = "certificates.request-submitted"
REJECTED = "certificates.rejected"
ISSUED = "certificates.issued"
REVOKED = "certificates.revoked"
DOCUMENT_SOURCE = "generated_document"
STEP_SOURCE = "certificate_approval"

_REQUEST_VARS = {"student_name", "certificate_name"}
_DOCUMENT_VARS = {"document_label"}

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

catalog.register(
    REQUEST_SUBMITTED,
    template_code=REQUEST_SUBMITTED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_DOCUMENT_VARS,
    description="A certificate waits for this person's approval.",
)
catalog.register(
    REJECTED,
    template_code=REJECTED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_DOCUMENT_VARS,
    description="A certificate this person prepared or asked for was rejected.",
)
catalog.register(
    ISSUED,
    template_code=ISSUED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_DOCUMENT_VARS,
    description="A certificate was issued and can be downloaded.",
)
catalog.register(
    REVOKED,
    template_code=REVOKED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_DOCUMENT_VARS,
    description="A certificate was revoked and is no longer valid.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        REQUEST_SUBMITTED,
        channel=_channel,
        subject="Certificate waiting for your approval",
        body="{{ document_label }} is waiting for your approval.",
        variables=_DOCUMENT_VARS,
    )
    # The reason is free text about a person, so the notice leaves it in the document.
    templates.register(
        REJECTED,
        channel=_channel,
        subject="Certificate rejected",
        body="{{ document_label }} was rejected. Open it to read the reason.",
        variables=_DOCUMENT_VARS,
    )
    templates.register(
        ISSUED,
        channel=_channel,
        subject="Certificate issued",
        body="{{ document_label }} was issued and is ready to download.",
        variables=_DOCUMENT_VARS,
    )
    # No reason here either: only holders of `certificates.revocation.view` may read it.
    templates.register(
        REVOKED,
        channel=_channel,
        subject="Certificate revoked",
        body="{{ document_label }} was revoked and is no longer valid.",
        variables=_DOCUMENT_VARS,
    )


def already_notified(document: GeneratedDocument, event: str = REQUEST_RECEIVED) -> bool:
    return Notification.objects.filter(
        event_key=event, source_type=DOCUMENT_SOURCE, source_id=document.pk
    ).exists()


def notify_request_received(document: GeneratedDocument) -> int:
    """Tell the office; returns how many were told. Checks scope for each key holder."""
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
    # Staff endpoints refuse a student or guardian whatever keys they hold.
    holders = holders_of_permission(GENERATE_KEY, tenant_id=document.tenant_id).exclude(
        pk__in=live_restricted_role_assignments().values("user_id")
    )
    return [
        user.pk
        for user in holders
        if holds_key_for(user, GENERATE_KEY, document) and holds_key_for(user, VIEW_KEY, document)
    ]


def notify_step_waiting(step: CertificateApproval, document: GeneratedDocument) -> int:
    """Tell everyone who can decide ``step`` and was not told since it was last assigned.

    A waiting step is saved only when it is entered or reassigned, so `updated_at` is when that was.
    Returns how many were told.
    """
    told = set(
        Notification.objects.filter(
            event_key=REQUEST_SUBMITTED,
            source_type=STEP_SOURCE,
            source_id=step.pk,
            created_at__gte=step.updated_at,
        ).values_list("user_id", flat=True)
    )
    recipients = [
        Recipient(user_id=user_id)
        for user_id in eligible_user_ids(step, document)
        if user_id not in told
    ]
    if not recipients:
        return 0
    notify(
        REQUEST_SUBMITTED,
        tenant_id=document.tenant_id,
        recipients=recipients,
        context={"document_label": _label(document)},
        source_type=STEP_SOURCE,
        source_id=step.pk,
    )
    return len(recipients)


def notify_rejected(document: GeneratedDocument) -> int:
    """Tell the document's preparers who can still open it; returns how many were told."""
    recipients = [Recipient(user_id=user_id) for user_id in _preparers_of(document)]
    if not recipients:
        logger.warning("nobody can be told that document %s was rejected", document.pk)
        return 0
    notify(
        REJECTED,
        tenant_id=document.tenant_id,
        recipients=recipients,
        context={"document_label": _label(document)},
        source_type=DOCUMENT_SOURCE,
        source_id=document.pk,
    )
    return len(recipients)


def notify_issued(document: GeneratedDocument) -> int:
    """Tell the preparers and the family that the PDF is ready; returns how many were told."""
    return _tell_preparers_and_family(ISSUED, document, label=_label(document))


def notify_revoked(certificate: IssuedCertificate) -> int:
    """Tell the preparers and the family; returns how many were told.

    A duplicate is named as one, because its original stays valid.
    """
    document = certificate.generated_document
    label = _label(document)
    if certificate.is_duplicate:
        label = f"A duplicate of {label}"
    return _tell_preparers_and_family(REVOKED, document, label=label)


def _tell_preparers_and_family(event: str, document: GeneratedDocument, *, label: str) -> int:
    """Each person once, whether they prepared the document or are its student's family."""
    recipients = [
        Recipient(user_id=user_id) for user_id in _preparers_of(document) | _family_of(document)
    ]
    if not recipients:
        logger.warning("nobody can be told of %s for document %s", event, document.pk)
        return 0
    notify(
        event,
        tenant_id=document.tenant_id,
        recipients=recipients,
        context={"document_label": label},
        source_type=DOCUMENT_SOURCE,
        source_id=document.pk,
    )
    return len(recipients)


def _preparers_of(document: GeneratedDocument) -> set[uuid.UUID]:
    """Everyone who prepared or asked for the document and can still open it."""
    preparers = User.objects.filter(
        pk__in=document.preparer_ids,
        tenant_id=document.tenant_id,
        is_active=True,
        deleted_at__isnull=True,
    )
    return {user.pk for user in preparers if _can_still_open(document, user)}


def _family_of(document: GeneratedDocument) -> set[uuid.UUID]:
    """The student and guardians who can open `/my-certificates` for this student."""
    student = document.student
    if student is None:
        return set()
    guardians = StudentGuardian.objects.alive().filter(
        student=student, has_portal_access=True, guardian__deleted_at__isnull=True
    )
    linked = {student.user_id, *guardians.values_list("guardian__user_id", flat=True)} - {None}
    holders = holders_of_permission(REQUEST_KEY, tenant_id=document.tenant_id)
    return set(holders.filter(pk__in=linked).values_list("pk", flat=True))


def _can_still_open(document: GeneratedDocument, user: User) -> bool:
    """A requester through their link to the student, a colleague through the view key."""
    if document.requested_in_portal and document.created_by == user.pk:
        rows = GeneratedDocument.objects.filter(pk=document.pk)
        return GeneratedDocument.filter_owned_by_user(rows, user).exists()
    return holds_key_for(user, VIEW_KEY, document)


def _label(document: GeneratedDocument) -> str:
    subject = document.student or document.staff
    name = document.document_template.name
    return f"{name} for {subject.full_name}" if subject is not None else name
