"""Notification triggers and platform default templates — admissions.md §12.

Each trigger is registered here by the task that ships the code sending it, so a
template never exists without a sender. Every trigger carries an in-app template:
`notify()` renders the inbox row's title and body from it.

Staff messages go to a named owner (`handled_by`, `assigned_to`) when there is one,
otherwise to every holder of the front-desk roles.
"""

from __future__ import annotations

from zoneinfo import ZoneInfo

from apps.admissions.models import Enquiry, Lead
from core.notifications.catalog import registry as catalog
from core.notifications.models import Notification, NotificationCategory, NotificationChannel
from core.notifications.services import Recipient, notify, role_recipients
from core.notifications.templates import registry as templates

ENQUIRY_RECEIVED = "admissions.enquiry-received"
FOLLOWUP_DUE = "admissions.followup-due"

ENQUIRY_SOURCE = "enquiry"
LEAD_SOURCE = "lead"
#: Who hears about an enquiry or a follow-up nobody owns (§12: `admission_staff`/`reception`).
UNOWNED_RECIPIENT_ROLES = ("admission_staff", "reception")

_ENQUIRY_VARS = {"enquiry.name", "enquiry.source", "school.name"}
_FOLLOWUP_VARS = {"lead.student_name", "lead.guardian_name", "lead.due_at", "school.name"}

catalog.register(
    ENQUIRY_RECEIVED,
    template_code=ENQUIRY_RECEIVED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_ENQUIRY_VARS,
    description="A new enquiry needs its handler, or the front desk, to pick it up.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        ENQUIRY_RECEIVED,
        channel=_channel,
        subject="New admission enquiry from {{ enquiry.name }}",
        body=(
            "{{ enquiry.name }} made an admission enquiry ({{ enquiry.source }}) at "
            "{{ school.name }}. Open the enquiries list to follow it up."
        ),
        variables=_ENQUIRY_VARS,
    )

# In-app only: push is §12's second channel and has no adapter yet.
catalog.register(
    FOLLOWUP_DUE,
    template_code=FOLLOWUP_DUE,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.IN_APP},
    variables=_FOLLOWUP_VARS,
    description="A lead's scheduled follow-up time has arrived.",
)
templates.register(
    FOLLOWUP_DUE,
    channel=NotificationChannel.IN_APP,
    subject="Follow-up due: {{ lead.student_name }}",
    body=(
        "The follow-up with {{ lead.guardian_name }} about {{ lead.student_name }} was due "
        "at {{ lead.due_at }}."
    ),
    variables=_FOLLOWUP_VARS,
)


def _owner_or_front_desk(tenant_id, owner_id) -> list[Recipient]:
    if owner_id is not None:
        return [Recipient(user_id=owner_id)]
    return front_desk_recipients(tenant_id)


def enquiry_already_notified(enquiry: Enquiry) -> bool:
    """A redelivered task must not notify twice: `notify()` stamps the source on every row."""
    return Notification.objects.filter(
        event_key=ENQUIRY_RECEIVED, source_type=ENQUIRY_SOURCE, source_id=enquiry.pk
    ).exists()


def notify_enquiry_received(enquiry: Enquiry) -> None:
    recipients = _owner_or_front_desk(enquiry.tenant_id, enquiry.handled_by)
    if not recipients:
        return
    notify(
        ENQUIRY_RECEIVED,
        tenant_id=enquiry.tenant_id,
        recipients=recipients,
        context={
            "enquiry.name": enquiry.enquirer_name,
            "enquiry.source": enquiry.get_source_display(),
            "school.name": enquiry.tenant.name,
        },
        source_type=ENQUIRY_SOURCE,
        source_id=enquiry.pk,
    )


def front_desk_recipients(tenant_id) -> list[Recipient]:
    """Who hears about an unowned enquiry or lead; a sweep reads it once per tenant."""
    return role_recipients(tenant_id, UNOWNED_RECIPIENT_ROLES)


def notify_follow_up_due(lead: Lead, *, front_desk: list[Recipient]) -> None:
    """One reminder for the lead's current `next_follow_up_at`; the sweep stamps it (D10).

    ``front_desk`` is `front_desk_recipients(tenant)`, used when the lead has no owner.
    """
    owner = lead.assigned_to
    recipients = [Recipient(user_id=owner)] if owner is not None else front_desk
    if not recipients or lead.next_follow_up_at is None:
        return
    due = lead.next_follow_up_at.astimezone(ZoneInfo(lead.tenant.timezone))
    notify(
        FOLLOWUP_DUE,
        tenant_id=lead.tenant_id,
        recipients=recipients,
        context={
            "lead.student_name": lead.student_name,
            "lead.guardian_name": lead.guardian_name,
            "lead.due_at": due.strftime("%d %b %Y %H:%M"),
            "school.name": lead.tenant.name,
        },
        source_type=LEAD_SOURCE,
        source_id=lead.pk,
    )
