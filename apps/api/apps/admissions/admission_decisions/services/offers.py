"""The offer after approval (module doc §7.1, §12; D7, D8, D9): confirmation, reminders, lapse.

`confirm_offer` serves staff at the desk (`:confirm-offer`) and, with no acting user, the
applicant's own public route (PR D). It locks the application, then the decision, the order
every decision service uses; it reads no seat count, so it takes no campaign lock.

`lapse_and_remind_offers` is the daily sweep, run per tenant by `tasks.sweep_offers`:

- an unconfirmed offer past `offer_expires_at` moves its application to `offer_lapsed`
  (D8). No decision is created or changed (D9): the approvers are told who is first on
  the waitlist for that (campaign, class), and drafting a new accept stays a human step;
- otherwise an unconfirmed offer is reminded at T-3 and T-1 days, counted in the school's
  timezone, each once: `offer_reminder_stage` records the last one sent.

Each offer runs in its own savepoint under its own row locks, so one failure is logged and
retried by the next sweep while the rest go ahead.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import status

from apps.admissions.admission_decisions.services.common import (
    locked_application,
    locked_decision,
    move,
)
from apps.admissions.models import (
    AdmissionDecision,
    Application,
    ApplicationStatus,
    DecisionOutcome,
    DecisionStatus,
    OfferReminderStage,
)
from apps.admissions.views import FEATURE
from core.api.exceptions import CodedAPIException, Conflict
from core.audit.services import record_system_audit
from core.notifications.services import Recipient
from core.tenancy.features import is_feature_enabled
from core.tenancy.models import Tenant

logger = logging.getLogger(__name__)

#: Days before expiry, in the school's calendar, at which each reminder is due (D9).
T3_DAYS = 3
T1_DAYS = 1


class OfferExpired(CodedAPIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "The offer has expired and can no longer be confirmed."
    default_code = "offer_expired"


class OfferAlreadyConfirmed(CodedAPIException):
    """`meta` is `{offer_confirmed_at}`: a retry after a lost response can treat it as done."""

    status_code = status.HTTP_409_CONFLICT
    default_detail = "The offer is already confirmed."
    default_code = "offer_already_confirmed"


def _is_open_offer(decision: AdmissionDecision, application: Application) -> bool:
    return (
        decision.deleted_at is None
        and decision.status == DecisionStatus.APPROVED
        and decision.decision == DecisionOutcome.ACCEPTED
        and decision.offer_confirmed_at is None
        and decision.enrolled_student_id is None
        and decision.offer_expires_at is not None
        and application.deleted_at is None
        and application.status == ApplicationStatus.ACCEPTED
    )


@transaction.atomic
def confirm_offer(*, decision: AdmissionDecision, actor_id: uuid.UUID | None) -> AdmissionDecision:
    """Record that the applicant accepted the offer; the application stays `accepted` (D8).

    409 unless the decision is an approved accept; 409 `offer_already_confirmed` the second
    time (not idempotent, so the audit trail has exactly one confirmation); 409
    `offer_expired` after `offer_expires_at`; 409 when the application is no longer
    `accepted` (withdrawn, lapsed). ``actor_id`` is None for the applicant's own route.
    """
    application = locked_application(decision.application_id)
    decision = locked_decision(decision.pk)
    if decision.status != DecisionStatus.APPROVED or decision.decision != DecisionOutcome.ACCEPTED:
        raise Conflict("Only an approved accept has an offer to confirm.")
    if decision.offer_confirmed_at is not None:
        raise OfferAlreadyConfirmed(
            meta={"offer_confirmed_at": decision.offer_confirmed_at.isoformat()}
        )
    if decision.offer_expires_at is None or decision.offer_expires_at < timezone.now():
        raise OfferExpired()
    if application.status != ApplicationStatus.ACCEPTED:
        raise Conflict(f"The application is {application.status}, not accepted.")
    decision.offer_confirmed_at = timezone.now()
    decision.updated_by = actor_id
    decision.save(update_fields=["offer_confirmed_at", "updated_by", "updated_at"])
    return decision


def _start_of(day: datetime.date, zone: ZoneInfo) -> datetime.datetime:
    return datetime.datetime.combine(day, datetime.time.min, tzinfo=zone)


def due_reminder(
    decision: AdmissionDecision, *, zone: ZoneInfo, today: datetime.date
) -> str | None:
    """The reminder stage due now, or None; T-1 replaces a T-3 that was never sent."""
    assert decision.offer_expires_at is not None
    days_left = (decision.offer_expires_at.astimezone(zone).date() - today).days
    stage = decision.offer_reminder_stage
    if days_left <= T1_DAYS:
        return OfferReminderStage.T1 if stage != OfferReminderStage.T1 else None
    if days_left <= T3_DAYS:
        return OfferReminderStage.T3 if not stage else None
    return None


def top_waitlisted(application: Application) -> AdmissionDecision | None:
    """The approved waitlist place first in line for the application's (campaign, class).

    Only places on the application's campus or on none: the notice goes to approvers who
    may be scoped to that campus.
    """
    return (
        AdmissionDecision.objects.alive()
        .filter(
            Q(application__campus_id=application.campus_id) | Q(application__campus__isnull=True),
            status=DecisionStatus.APPROVED,
            decision=DecisionOutcome.WAITLISTED,
            application__admission_campaign_id=application.admission_campaign_id,
            application__school_class_id=application.school_class_id,
            application__status=ApplicationStatus.WAITLISTED,
            application__deleted_at__isnull=True,
        )
        .select_related("application")
        .order_by("waitlist_position", "decided_at", "pk")
        .first()
    )


def _sweep_one(
    decision_id: uuid.UUID,
    application_id: uuid.UUID,
    *,
    now: datetime.datetime,
    zone: ZoneInfo,
    today: datetime.date,
    approvers: dict[uuid.UUID | None, list[Recipient]],
) -> bool:
    """Lapse or remind one offer under its locks; False when nothing was due."""
    from apps.admissions import notifications

    application = locked_application(application_id)
    decision = locked_decision(decision_id)
    if not _is_open_offer(decision, application):
        return False  # confirmed, withdrawn or decided again since the candidates were read
    decision.application = application
    assert decision.offer_expires_at is not None

    if decision.offer_expires_at < now:
        move(application, ApplicationStatus.OFFER_LAPSED, None)
        campus_id = application.campus_id
        if campus_id not in approvers:
            approvers[campus_id] = notifications.offer_lapse_recipients(
                application.tenant_id, campus_id
            )
        notifications.notify_offer_lapsed(
            decision, next_in_line=top_waitlisted(application), recipients=approvers[campus_id]
        )
        record_system_audit(
            decision.tenant_id,
            "offer_lapse",
            decision,
            context={
                "application_id": str(application.pk),
                "application_status": application.status,
                "offer_expires_at": decision.offer_expires_at.isoformat(),
            },
        )
        return True

    stage = due_reminder(decision, zone=zone, today=today)
    if stage is None:
        return False
    notifications.notify_offer_reminder(decision, zone=zone)
    decision.offer_reminder_stage = stage
    decision.save(update_fields=["offer_reminder_stage", "updated_at"])
    return True


def lapse_and_remind_offers(tenant_id: uuid.UUID) -> int:
    """One school's offers: lapse the expired, remind at T-3 and T-1. The caller binds the tenant.

    Returns how many offers were lapsed or reminded. A school with the module switched off
    is skipped: a lapse is terminal.
    """
    if not is_feature_enabled(FEATURE, tenant_id=tenant_id):
        return 0
    tenant = Tenant.objects.get(pk=tenant_id)
    zone = ZoneInfo(tenant.timezone)
    now = timezone.now()
    today = now.astimezone(zone).date()
    # Anything expiring before the start of T-3's following day may be due.
    horizon = _start_of(today + datetime.timedelta(days=T3_DAYS + 1), zone)
    candidates = list(
        AdmissionDecision.objects.alive()
        .filter(
            tenant_id=tenant_id,
            status=DecisionStatus.APPROVED,
            decision=DecisionOutcome.ACCEPTED,
            offer_confirmed_at__isnull=True,
            enrolled_student__isnull=True,
            offer_expires_at__lt=horizon,
            application__status=ApplicationStatus.ACCEPTED,
            application__deleted_at__isnull=True,
        )
        .order_by("offer_expires_at", "pk")
        .values_list("pk", "application_id")
    )
    approvers: dict[uuid.UUID | None, list[Recipient]] = {}
    acted = 0
    for decision_id, application_id in candidates:
        try:
            # A savepoint per offer: one failure rolls back only its own lapse or reminder.
            with transaction.atomic():
                done = _sweep_one(
                    decision_id,
                    application_id,
                    now=now,
                    zone=zone,
                    today=today,
                    approvers=approvers,
                )
        except Exception:
            logger.exception("Offer sweep failed for decision %s", decision_id)
            continue
        acted += int(done)
    return acted
