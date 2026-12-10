"""Notification triggers and platform default templates — admissions.md §12.

Each trigger is registered here by the task that ships the code sending it, so a
template never exists without a sender. Every trigger carries an in-app template:
`notify()` renders the inbox row's title and body from it.

Staff messages go to a named owner (`handled_by`, `assigned_to`) when there is one,
otherwise to every holder of the front-desk roles.

Applicant messages go to `Recipient(email=application.guardian_email)` (ADR-0042) and
are skipped when the application has no email. They use triggers of their own, never
shared with staff, so a staff render never sees the applicant's context (D3), and no
context ever carries an applicant token (D5). Each is stamped with its source
(`application`, `application_document` for a rejection, `interview` for an interview), so
`soft_delete_application` can find them (ADR-0042 §8) and a redelivered task can tell it
already ran.

`admissions.interview-scheduled` is the one trigger §12 gives both the applicant and the
interviewer. Each gets its own `notify()` call, and the context holds only the interview's
own facts, so neither render carries anything the other should not see.
"""

from __future__ import annotations

from zoneinfo import ZoneInfo

from apps.admissions.models import Application, ApplicationDocument, Enquiry, Interview, Lead
from core.notifications.catalog import registry as catalog
from core.notifications.models import Notification, NotificationCategory, NotificationChannel
from core.notifications.services import Recipient, notify, role_recipients
from core.notifications.templates import registry as templates

ENQUIRY_RECEIVED = "admissions.enquiry-received"
FOLLOWUP_DUE = "admissions.followup-due"

APPLICATION_SUBMITTED = "admissions.application-submitted"
APPLICATION_RECEIVED = "admissions.application-received"
DOCUMENT_REJECTED = "admissions.document-rejected"
INTERVIEW_SCHEDULED = "admissions.interview-scheduled"

ENQUIRY_SOURCE = "enquiry"
LEAD_SOURCE = "lead"
APPLICATION_SOURCE = "application"
# A rejection is stamped with its document, so a redelivered task notifies once per document.
DOCUMENT_SOURCE = "application_document"
# Per interview, not per application: a rescheduled interview is announced again.
INTERVIEW_SOURCE = "interview"
#: Who hears about an enquiry or a follow-up nobody owns (§12: `admission_staff`/`reception`).
UNOWNED_RECIPIENT_ROLES = ("admission_staff", "reception")
#: Who hears about a submitted application (§12).
APPLICATION_STAFF_ROLES = ("admission_staff",)

_ENQUIRY_VARS = {"enquiry.name", "enquiry.source", "school.name"}
_FOLLOWUP_VARS = {"lead.student_name", "lead.guardian_name", "lead.due_at", "school.name"}
_APPLICATION_VARS = {
    "application.number",
    "applicant.name",
    "campaign.name",
    "school.name",
}
_DOCUMENT_VARS = {
    "application.number",
    "applicant.name",
    "document.type",
    "document.reason",
    "school.name",
}
_INTERVIEW_VARS = {
    "application.number",
    "applicant.name",
    "interview.at",
    "interview.mode",
    "interview.location",
    "school.name",
}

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


# Email only for now: SMS is §12's second applicant channel and has no adapter yet.
catalog.register(
    APPLICATION_SUBMITTED,
    template_code=APPLICATION_SUBMITTED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_APPLICATION_VARS,
    description="Tells the applicant their application reached the school.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        APPLICATION_SUBMITTED,
        channel=_channel,
        subject="{{ school.name }} received application {{ application.number }}",
        body=(
            "Thank you. {{ school.name }} received the application for {{ applicant.name }} "
            "({{ campaign.name }}), number {{ application.number }}. Keep this number: the "
            "school's admissions page can email you a link to track it."
        ),
        variables=_APPLICATION_VARS,
    )

catalog.register(
    APPLICATION_RECEIVED,
    template_code=APPLICATION_RECEIVED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_APPLICATION_VARS,
    description="A submitted application is waiting for admission staff to review it.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        APPLICATION_RECEIVED,
        channel=_channel,
        subject="New application {{ application.number }}: {{ applicant.name }}",
        body=(
            "{{ applicant.name }} applied to {{ campaign.name }} at {{ school.name }} "
            "(application {{ application.number }}). Open the applications list to review it."
        ),
        variables=_APPLICATION_VARS,
    )

catalog.register(
    DOCUMENT_REJECTED,
    template_code=DOCUMENT_REJECTED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_DOCUMENT_VARS,
    description="Asks the applicant to upload a rejected document again.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        DOCUMENT_REJECTED,
        channel=_channel,
        subject="Please upload the {{ document.type }} again",
        body=(
            "{{ school.name }} could not accept the {{ document.type }} for {{ applicant.name }} "
            "(application {{ application.number }}): {{ document.reason }} Please upload it "
            "again from the school's admissions tracking page."
        ),
        variables=_DOCUMENT_VARS,
    )

# Email (and in-app for the interviewer); SMS is §12's third channel and has no adapter yet.
catalog.register(
    INTERVIEW_SCHEDULED,
    template_code=INTERVIEW_SCHEDULED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_INTERVIEW_VARS,
    description="An admission interview was booked, for the applicant and the interviewer.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        INTERVIEW_SCHEDULED,
        channel=_channel,
        subject="Admission interview for {{ applicant.name }}: {{ interview.at }}",
        body=(
            "{{ school.name }} has booked an admission interview for {{ applicant.name }} "
            "(application {{ application.number }}) on {{ interview.at }}, "
            "{{ interview.mode }}. Location: {{ interview.location }}."
        ),
        variables=_INTERVIEW_VARS,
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


def _applicant(application: Application) -> list[Recipient]:
    """The applicant's email as an external recipient; none when the application has none."""
    email = application.guardian_email.strip()
    return [Recipient(email=email)] if email else []


def _application_context(application: Application) -> dict[str, object]:
    return {
        "application.number": application.application_no,
        "applicant.name": application.applicant_name,
        "campaign.name": application.admission_campaign.name,
        "school.name": application.tenant.name,
    }


def application_already_notified(application: Application) -> bool:
    """A redelivered task must not notify twice: `notify()` stamps the source on every row."""
    return Notification.objects.filter(
        event_key__in=(APPLICATION_SUBMITTED, APPLICATION_RECEIVED),
        source_type=APPLICATION_SOURCE,
        source_id=application.pk,
    ).exists()


def notify_application_submitted(application: Application) -> None:
    """Two triggers, two contexts: the applicant's email and the staff notice (D3)."""
    context = _application_context(application)
    applicant = _applicant(application)
    if applicant:
        notify(
            APPLICATION_SUBMITTED,
            tenant_id=application.tenant_id,
            recipients=applicant,
            context=context,
            source_type=APPLICATION_SOURCE,
            source_id=application.pk,
        )
    staff = role_recipients(application.tenant_id, APPLICATION_STAFF_ROLES)
    if staff:
        notify(
            APPLICATION_RECEIVED,
            tenant_id=application.tenant_id,
            recipients=staff,
            context=dict(context),
            source_type=APPLICATION_SOURCE,
            source_id=application.pk,
        )


def document_rejection_already_notified(document: ApplicationDocument) -> bool:
    """As `application_already_notified`, per document: a document is rejected once."""
    return Notification.objects.filter(
        event_key=DOCUMENT_REJECTED, source_type=DOCUMENT_SOURCE, source_id=document.pk
    ).exists()


def notify_document_rejected(document: ApplicationDocument) -> None:
    application = document.application
    applicant = _applicant(application)
    if not applicant:
        return
    notify(
        DOCUMENT_REJECTED,
        tenant_id=application.tenant_id,
        recipients=applicant,
        context={
            "application.number": application.application_no,
            "applicant.name": application.applicant_name,
            "document.type": document.get_document_type_display(),
            "document.reason": document.rejection_reason,
            "school.name": application.tenant.name,
        },
        source_type=DOCUMENT_SOURCE,
        source_id=document.pk,
    )


def interview_already_notified(interview: Interview) -> bool:
    """As `document_rejection_already_notified`, per interview: a booking is announced once."""
    return Notification.objects.filter(
        event_key=INTERVIEW_SCHEDULED, source_type=INTERVIEW_SOURCE, source_id=interview.pk
    ).exists()


def notify_interview_scheduled(interview: Interview) -> None:
    """The applicant by email (skipped without one), the interviewer in-app and by email.

    The time is rendered in the school's timezone; no context carries a token (D5).
    """
    application = interview.application
    tenant = application.tenant
    at = interview.scheduled_at.astimezone(ZoneInfo(tenant.timezone))
    context = {
        "application.number": application.application_no,
        "applicant.name": application.applicant_name,
        "interview.at": f"{at:%d %b %Y %H:%M} ({tenant.timezone})",
        "interview.mode": interview.get_mode_display(),
        "interview.location": interview.location or "to be confirmed",
        "school.name": tenant.name,
    }
    audiences = [_applicant(application)]
    if interview.interviewer.user_id is not None:
        audiences.append([Recipient(user_id=interview.interviewer.user_id)])
    for recipients in audiences:
        if recipients:
            notify(
                INTERVIEW_SCHEDULED,
                tenant_id=application.tenant_id,
                recipients=recipients,
                context=dict(context),
                source_type=INTERVIEW_SOURCE,
                source_id=interview.pk,
            )
