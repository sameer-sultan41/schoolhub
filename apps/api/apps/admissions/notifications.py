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

Decision messages are stamped `admission_decision` with the decision's id: a waitlisted
applicant can get a second outcome, and each is sent once. `admissions.decision-pending`
goes to the users holding the roles that approve by default (`permissions.APPROVERS`)
on the application's campus or school-wide, never to the drafter, who cannot approve it
anyway (D7). `admissions.application-received` is scoped to the campus the same way.

Reminders reuse the trigger §12 names for them: the T-3 and T-1 offer reminders are
`admissions.decision-outcome` with a reminder sentence as `decision.next_step`, and the
day-before interview reminder is `admissions.interview-scheduled`. Their sweeps dedupe on a
column (`offer_reminder_stage`, `interviews.reminder_sent_at`), not on the notification
source, which the first announcement already carries. `admissions.offer-lapsed` (D9) goes
to the approving roles on the campus, stamped with the lapsed decision.
"""

from __future__ import annotations

from zoneinfo import ZoneInfo

from apps.admissions.models import (
    AdmissionDecision,
    Application,
    ApplicationDocument,
    DecisionOutcome,
    Enquiry,
    Interview,
    Lead,
)
from apps.admissions.permissions import APPROVERS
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
DECISION_PENDING = "admissions.decision-pending"
DECISION_OUTCOME = "admissions.decision-outcome"
OFFER_LAPSED = "admissions.offer-lapsed"
TRACKING_LINK = "admissions.tracking-link"

ENQUIRY_SOURCE = "enquiry"
LEAD_SOURCE = "lead"
APPLICATION_SOURCE = "application"
# A rejection is stamped with its document, so a redelivered task notifies once per document.
DOCUMENT_SOURCE = "application_document"
# Per interview, not per application: a rescheduled interview is announced again.
INTERVIEW_SOURCE = "interview"
# Per decision: a waitlisted application can be decided again.
DECISION_SOURCE = "admission_decision"
# Offer reminders reuse the outcome template, so they carry their own source: a reminder
# stamped like the outcome would make a redelivered outcome task skip the outcome email.
DECISION_REMINDER_SOURCE = "admission_decision_reminder"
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
_DECISION_PENDING_VARS = {
    "application.number",
    "applicant.name",
    "campaign.name",
    "decision.outcome",
    "school.name",
}
_OFFER_LAPSED_VARS = {
    "application.number",
    "applicant.name",
    "campaign.name",
    "class.name",
    "waitlist.next",
    "school.name",
}
_TRACKING_LINK_VARS = {
    "application.number",
    "applicant.name",
    "tracking.link",
    "tracking.minutes",
    "school.name",
}
_DECISION_OUTCOME_VARS = {
    "application.number",
    "applicant.name",
    "campaign.name",
    "decision.outcome",
    "decision.next_step",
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
        # Worded for both the booking and the day-before reminder, which share it (§12).
        body=(
            "The admission interview for {{ applicant.name }} (application "
            "{{ application.number }}) at {{ school.name }} is on {{ interview.at }}, "
            "{{ interview.mode }}. Location: {{ interview.location }}."
        ),
        variables=_INTERVIEW_VARS,
    )


catalog.register(
    DECISION_PENDING,
    template_code=DECISION_PENDING,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_DECISION_PENDING_VARS,
    description="A drafted admission decision is waiting for an approver.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        DECISION_PENDING,
        channel=_channel,
        subject="Decision to approve: {{ applicant.name }} ({{ decision.outcome }})",
        body=(
            "A decision to mark {{ applicant.name }} (application {{ application.number }}, "
            "{{ campaign.name }}) as {{ decision.outcome }} is waiting for approval at "
            "{{ school.name }}. Open the decisions queue to approve or return it."
        ),
        variables=_DECISION_PENDING_VARS,
    )

# Email only for now: SMS is §12's second applicant channel and has no adapter yet.
catalog.register(
    DECISION_OUTCOME,
    template_code=DECISION_OUTCOME,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_DECISION_OUTCOME_VARS,
    description="Tells the applicant the school's decision: an offer, a waitlist place or a no.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        DECISION_OUTCOME,
        channel=_channel,
        subject="Admission decision for {{ applicant.name }}",
        body=(
            "{{ school.name }} has decided on the application for {{ applicant.name }} "
            "({{ campaign.name }}, application {{ application.number }}): "
            "{{ decision.outcome }}. {{ decision.next_step }}"
        ),
        variables=_DECISION_OUTCOME_VARS,
    )

catalog.register(
    OFFER_LAPSED,
    template_code=OFFER_LAPSED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_OFFER_LAPSED_VARS,
    description="An unconfirmed offer lapsed; approvers see who is first on the waitlist (D9).",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        OFFER_LAPSED,
        channel=_channel,
        subject="Offer lapsed: {{ applicant.name }} ({{ campaign.name }})",
        body=(
            "The offer to {{ applicant.name }} (application {{ application.number }}, "
            "{{ campaign.name }}, {{ class.name }}) at {{ school.name }} lapsed without being "
            "confirmed. {{ waitlist.next }} A new accept is drafted and approved as usual; "
            "nobody is accepted automatically."
        ),
        variables=_OFFER_LAPSED_VARS,
    )


# Email only: the link is the one applicant message that must reach the address it was
# asked for, never an inbox of a user account (D5).
catalog.register(
    TRACKING_LINK,
    template_code=TRACKING_LINK,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_TRACKING_LINK_VARS,
    description="Emails the applicant a single-use link back to their tracking page (D5).",
)
# In-app too: the catalog adds it to every trigger as the mandatory floor (`MANDATORY_CHANNEL`),
# so a trigger without an in-app template records and sends nothing.
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        TRACKING_LINK,
        channel=_channel,
        subject="Your link to application {{ application.number }}",
        body=(
            "Open this link to see the application for {{ applicant.name }} "
            "(application {{ application.number }}) at {{ school.name }}: "
            "{{ tracking.link }} It works once, for {{ tracking.minutes }} minutes. If you did "
            "not ask for it, ignore this email."
        ),
        variables=_TRACKING_LINK_VARS,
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
    staff = role_recipients(
        application.tenant_id, APPLICATION_STAFF_ROLES, campus_id=application.campus_id
    )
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


def _decision_context(decision: AdmissionDecision) -> dict[str, object]:
    application = decision.application
    return {
        "application.number": application.application_no,
        "applicant.name": application.applicant_name,
        "campaign.name": application.admission_campaign.name,
        "decision.outcome": decision.get_decision_display().lower(),
        "school.name": application.tenant.name,
    }


def decision_already_notified(decision: AdmissionDecision, event_key: str) -> bool:
    """As `interview_already_notified`, per decision and trigger."""
    return Notification.objects.filter(
        event_key=event_key, source_type=DECISION_SOURCE, source_id=decision.pk
    ).exists()


def notify_decision_pending(decision: AdmissionDecision) -> None:
    """Every approving role that reaches the application's campus, except the drafter (D7)."""
    recipients = [
        recipient
        for recipient in role_recipients(
            decision.tenant_id, APPROVERS, campus_id=decision.application.campus_id
        )
        if recipient.user_id != decision.created_by
    ]
    if not recipients:
        return
    notify(
        DECISION_PENDING,
        tenant_id=decision.tenant_id,
        recipients=recipients,
        context=_decision_context(decision),
        source_type=DECISION_SOURCE,
        source_id=decision.pk,
    )


def _next_step(decision: AdmissionDecision) -> str:
    """What the applicant does now; dates in the school's timezone. Never a token (D5)."""
    if decision.decision == DecisionOutcome.ACCEPTED and decision.offer_expires_at is not None:
        tenant = decision.application.tenant
        expires = decision.offer_expires_at.astimezone(ZoneInfo(tenant.timezone))
        return (
            f"Please confirm the offer by {expires:%d %b %Y %H:%M} ({tenant.timezone}) from "
            "the school's admissions tracking page."
        )
    if decision.decision == DecisionOutcome.WAITLISTED and decision.waitlist_position:
        return f"The application is number {decision.waitlist_position} on the waitlist."
    return ""


def notify_decision_outcome(decision: AdmissionDecision) -> None:
    """The applicant's email (skipped without one); no rejection reason is shared."""
    applicant = _applicant(decision.application)
    if not applicant:
        return
    context = _decision_context(decision)
    context["decision.next_step"] = _next_step(decision)
    notify(
        DECISION_OUTCOME,
        tenant_id=decision.tenant_id,
        recipients=applicant,
        context=context,
        source_type=DECISION_SOURCE,
        source_id=decision.pk,
    )


def offer_reminder_next_step(decision: AdmissionDecision, *, zone: ZoneInfo) -> str:
    """The reminder's sentence in `decision.next_step`: the deadline, in the school's timezone."""
    assert decision.offer_expires_at is not None
    expires = decision.offer_expires_at.astimezone(zone)
    return (
        f"Reminder: the offer expires on {expires:%d %b %Y %H:%M} ({zone.key}). Please confirm "
        "it before then from the school's admissions tracking page."
    )


def notify_offer_reminder(decision: AdmissionDecision, *, zone: ZoneInfo) -> None:
    """T-3 or T-1 (D9): `admissions.decision-outcome` again, as §12 names it, to the applicant.

    Skipped without an email; the sweep still records the stage, so it is not retried daily.
    """
    applicant = _applicant(decision.application)
    if not applicant:
        return
    context = _decision_context(decision)
    context["decision.next_step"] = offer_reminder_next_step(decision, zone=zone)
    notify(
        DECISION_OUTCOME,
        tenant_id=decision.tenant_id,
        recipients=applicant,
        context=context,
        source_type=DECISION_REMINDER_SOURCE,
        source_id=decision.pk,
    )


def offer_lapse_recipients(tenant_id, campus_id) -> list[Recipient]:
    """The approving roles reaching ``campus_id``; the sweep reads it once per campus."""
    return role_recipients(tenant_id, APPROVERS, campus_id=campus_id)


def _waitlist_next(next_in_line: AdmissionDecision | None) -> str:
    if next_in_line is None:
        return (
            "No applicant on this application's campus, or without a campus, is waiting "
            "on the waitlist for this class."
        )
    waiting = next_in_line.application
    return (
        f"First on the waitlist: {waiting.applicant_name} (application "
        f"{waiting.application_no}, place {next_in_line.waitlist_position})."
    )


def notify_offer_lapsed(
    decision: AdmissionDecision,
    *,
    next_in_line: AdmissionDecision | None,
    recipients: list[Recipient],
) -> None:
    """`admissions.offer-lapsed` to the approvers (D9), stamped with the lapsed decision."""
    if not recipients:
        return
    application = decision.application
    notify(
        OFFER_LAPSED,
        tenant_id=decision.tenant_id,
        recipients=recipients,
        context={
            "application.number": application.application_no,
            "applicant.name": application.applicant_name,
            "campaign.name": application.admission_campaign.name,
            "class.name": application.school_class.name,
            "waitlist.next": _waitlist_next(next_in_line),
            "school.name": application.tenant.name,
        },
        source_type=DECISION_SOURCE,
        source_id=decision.pk,
    )


def notify_tracking_link(application: Application, *, link: str, minutes: int) -> None:
    """`admissions.tracking-link` to the application's email; ``link`` holds the single-use
    link token, never the session token (D5). Stamped with the application, so
    `soft_delete_application` sweeps it."""
    applicant = _applicant(application)
    if not applicant:
        return
    notify(
        TRACKING_LINK,
        tenant_id=application.tenant_id,
        recipients=applicant,
        context={
            "application.number": application.application_no,
            "applicant.name": application.applicant_name,
            "tracking.link": link,
            "tracking.minutes": str(minutes),
            "school.name": application.tenant.name,
        },
        source_type=APPLICATION_SOURCE,
        source_id=application.pk,
    )
