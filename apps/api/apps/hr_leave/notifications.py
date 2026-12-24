"""Notification triggers and platform default templates for hr_leave (hr-leave.md §12).

`hr.leave-submitted` goes to whoever may decide a staff leave request's current step, and
`hr.leave-decided` to the requester and HR once it is approved or rejected. When no one may
decide the current step, `hr.leave-unassigned` asks HR to reassign it. The caller works
out the recipients (`leave_requests.services`), because who may decide is the approval rule's
question, not this module's.

`hr.leave-escalation` goes to a pending step's eligible users and HR every `escalation_days`
it waits, and `hr.leave-coverage` to the subject's manager and `school_admin` on the day an
approved leave starts (`reminders`).

`hr.year-close` goes to the holders of `hr.leave-balance.update` (HR staff): the year was closed,
could not be (no next session yet), or left balances overdrawn that need an `:adjust`. The
notice carries counts and a link to the balances list, never staff names: every holder of the
key gets it, and a campus-scoped one must not learn of staff outside their scope.
"""

from __future__ import annotations

import logging
import uuid

from core.notifications.catalog import registry as catalog
from core.notifications.models import (
    Notification,
    NotificationCategory,
    NotificationChannel,
)
from core.notifications.services import Recipient, notify
from core.notifications.templates import registry as templates
from core.rbac.permissions import holders_of_permission
from core.tenancy.models import Tenant
from core.tenancy.urls import tenant_app_url

logger = logging.getLogger(__name__)

YEAR_CLOSE = "hr.year-close"
YEAR_CLOSE_SOURCE = "leave_year"
YEAR_CLOSE_RECIPIENT_KEY = "hr.leave-balance.update"
# The dashboard's HR balances list, where HR finds and adjusts them.
BALANCES_PATH = "/hr/balances"

_VARS = {"year_start", "year_end", "outcome", "balances_url"}

catalog.register(
    YEAR_CLOSE,
    template_code=YEAR_CLOSE,
    category=NotificationCategory.HR,
    channels={NotificationChannel.EMAIL},
    variables=_VARS,
    description="A leave year was closed, could not be, or left overdrawn balances.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        YEAR_CLOSE,
        channel=_channel,
        subject="Leave year {{ year_start }} to {{ year_end }}: year close",
        body="{{ outcome }} Review the balances: {{ balances_url }}",
        variables=_VARS,
    )


def notify_year_close(
    *,
    tenant_id: uuid.UUID,
    year_start: str,
    year_end: str,
    outcome: str,
    source_id: uuid.UUID,
    once: bool = False,
) -> int:
    """Tell HR staff; returns how many were notified.

    ``once`` skips the notice when one with the same ``source_id`` was already sent, so a
    daily sweep that meets the same unresolved problem does not repeat itself every night.
    The caller binds the tenant.
    """
    if (
        once
        and Notification.objects.filter(
            event_key=YEAR_CLOSE, source_type=YEAR_CLOSE_SOURCE, source_id=source_id
        ).exists()
    ):
        return 0
    user_ids = list(
        holders_of_permission(YEAR_CLOSE_RECIPIENT_KEY, tenant_id=tenant_id).values_list(
            "pk", flat=True
        )
    )
    if not user_ids:
        logger.warning("year close for tenant %s has no HR staff to tell", tenant_id)
        return 0
    notify(
        YEAR_CLOSE,
        tenant_id=tenant_id,
        recipients=[Recipient(user_id=user_id) for user_id in user_ids],
        context={
            "year_start": year_start,
            "year_end": year_end,
            "outcome": outcome,
            "balances_url": tenant_app_url(Tenant.objects.get(pk=tenant_id), BALANCES_PATH),
        },
        source_type=YEAR_CLOSE_SOURCE,
        source_id=source_id,
    )
    return len(user_ids)


LEAVE_SUBMITTED = "hr.leave-submitted"
LEAVE_DECIDED = "hr.leave-decided"
LEAVE_UNASSIGNED = "hr.leave-unassigned"
LEAVE_SOURCE = "leave_request"

_SUBMITTED_VARS = {"staff_name", "leave_type", "start_date", "end_date", "days_count"}
_DECIDED_VARS = {"staff_name", "leave_type", "start_date", "end_date", "decision"}

catalog.register(
    LEAVE_SUBMITTED,
    template_code=LEAVE_SUBMITTED,
    category=NotificationCategory.HR,
    channels={NotificationChannel.EMAIL},
    variables=_SUBMITTED_VARS,
    description="A staff leave request is waiting on you at its current approval step.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        LEAVE_SUBMITTED,
        channel=_channel,
        subject="Leave request from {{ staff_name }}",
        body=(
            "{{ staff_name }} has requested {{ leave_type }} from {{ start_date }} to "
            "{{ end_date }} ({{ days_count }} day(s)) and is waiting on your decision."
        ),
        variables=_SUBMITTED_VARS,
    )

catalog.register(
    LEAVE_DECIDED,
    template_code=LEAVE_DECIDED,
    category=NotificationCategory.HR,
    channels={NotificationChannel.EMAIL, NotificationChannel.PUSH},
    variables=_DECIDED_VARS,
    description="A step of a staff leave request, or the request, was decided.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL, NotificationChannel.PUSH):
    templates.register(
        LEAVE_DECIDED,
        channel=_channel,
        subject="Leave for {{ staff_name }} was {{ decision }}",
        body=(
            "The {{ leave_type }} request for {{ staff_name }} from {{ start_date }} to "
            "{{ end_date }} was {{ decision }}."
        ),
        variables=_DECIDED_VARS,
    )


catalog.register(
    LEAVE_UNASSIGNED,
    template_code=LEAVE_UNASSIGNED,
    category=NotificationCategory.HR,
    channels={NotificationChannel.EMAIL},
    variables=_SUBMITTED_VARS,
    description="A staff leave request's current step has no one who may decide it.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        LEAVE_UNASSIGNED,
        channel=_channel,
        subject="Leave request from {{ staff_name }} needs an approver",
        body=(
            "{{ staff_name }} has requested {{ leave_type }} from {{ start_date }} to "
            "{{ end_date }} ({{ days_count }} day(s)), and no one may decide its current "
            "step. Reassign the step or decide it as HR."
        ),
        variables=_SUBMITTED_VARS,
    )


def _leave_context(request) -> dict[str, object]:
    return {
        "staff_name": request.staff.full_name,
        "leave_type": request.leave_type.name,
        "start_date": request.start_date.isoformat(),
        "end_date": request.end_date.isoformat(),
    }


def notify_leave_submitted(*, request, recipient_ids: list[uuid.UUID]) -> int:
    """Tell the people who may decide the current step; returns how many were told."""
    if not recipient_ids:
        logger.warning("staff leave request %s has no one to decide its current step", request.pk)
        return 0
    notify(
        LEAVE_SUBMITTED,
        tenant_id=request.tenant_id,
        recipients=[Recipient(user_id=user_id) for user_id in recipient_ids],
        context={**_leave_context(request), "days_count": str(request.days_count)},
        source_type=LEAVE_SOURCE,
        source_id=request.pk,
    )
    return len(recipient_ids)


def notify_leave_unassigned(*, request, recipient_ids: list[uuid.UUID]) -> int:
    """Tell HR that the current step has no one to decide it; returns how many were told."""
    if not recipient_ids:
        logger.warning("staff leave request %s is stranded with no HR to tell", request.pk)
        return 0
    notify(
        LEAVE_UNASSIGNED,
        tenant_id=request.tenant_id,
        recipients=[Recipient(user_id=user_id) for user_id in recipient_ids],
        context={**_leave_context(request), "days_count": str(request.days_count)},
        source_type=LEAVE_SOURCE,
        source_id=request.pk,
    )
    return len(recipient_ids)


def notify_leave_decided(
    *, request, recipient_ids: list[uuid.UUID], decision: str | None = None
) -> int:
    """Tell people a step or the request was decided; returns how many were told.

    ``decision`` defaults to the request's final status; an intermediate step passes its own.
    """
    if not recipient_ids:
        return 0
    notify(
        LEAVE_DECIDED,
        tenant_id=request.tenant_id,
        recipients=[Recipient(user_id=user_id) for user_id in recipient_ids],
        context={**_leave_context(request), "decision": decision or request.status},
        source_type=LEAVE_SOURCE,
        source_id=request.pk,
    )
    return len(recipient_ids)


LEAVE_ESCALATION = "hr.leave-escalation"
LEAVE_COVERAGE = "hr.leave-coverage"
APPROVAL_SOURCE = "leave_approval"

_ESCALATION_VARS = {"staff_name", "leave_type", "start_date", "end_date", "days_waiting"}
_COVERAGE_VARS = {"staff_name", "leave_type", "start_date", "end_date", "days_count"}

catalog.register(
    LEAVE_ESCALATION,
    template_code=LEAVE_ESCALATION,
    category=NotificationCategory.HR,
    channels={NotificationChannel.EMAIL},
    variables=_ESCALATION_VARS,
    description="A staff leave request has waited on its current approval step too long.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        LEAVE_ESCALATION,
        channel=_channel,
        subject="Leave request from {{ staff_name }} is still waiting",
        body=(
            "The {{ leave_type }} request from {{ staff_name }} ({{ start_date }} to "
            "{{ end_date }}) has been waiting on a decision for {{ days_waiting }} day(s)."
        ),
        variables=_ESCALATION_VARS,
    )

catalog.register(
    LEAVE_COVERAGE,
    template_code=LEAVE_COVERAGE,
    category=NotificationCategory.HR,
    channels=set(),
    variables=_COVERAGE_VARS,
    description="An approved staff leave starts today, so the person needs cover.",
)
templates.register(
    LEAVE_COVERAGE,
    channel=NotificationChannel.IN_APP,
    subject="{{ staff_name }} is on leave from today",
    body=(
        "{{ staff_name }} is on {{ leave_type }} from {{ start_date }} to {{ end_date }} "
        "({{ days_count }} day(s))."
    ),
    variables=_COVERAGE_VARS,
)


def notify_leave_escalation(
    *, request, approval, recipient_ids: list[uuid.UUID], days_waiting: int
) -> int:
    """Remind the step's deciders and HR; returns how many were told.

    The source type carries the wait (`leave_approval:6`), so a redelivered or re-run sweep
    sends nothing twice while day 6 still follows day 3.
    """
    source_type = f"{APPROVAL_SOURCE}:{days_waiting}"
    if (
        not recipient_ids
        or Notification.objects.filter(
            event_key=LEAVE_ESCALATION, source_type=source_type, source_id=approval.pk
        ).exists()
    ):
        return 0
    notify(
        LEAVE_ESCALATION,
        tenant_id=request.tenant_id,
        recipients=[Recipient(user_id=user_id) for user_id in recipient_ids],
        context={**_leave_context(request), "days_waiting": str(days_waiting)},
        source_type=source_type,
        source_id=approval.pk,
    )
    return len(recipient_ids)


def notify_leave_coverage(*, request, recipient_ids: list[uuid.UUID]) -> int:
    """Tell the manager and school admins a leave starts today, once per request.

    The check on an earlier notice is what makes a re-run of the day's sweep harmless.
    """
    if (
        not recipient_ids
        or Notification.objects.filter(
            event_key=LEAVE_COVERAGE, source_type=LEAVE_SOURCE, source_id=request.pk
        ).exists()
    ):
        return 0
    notify(
        LEAVE_COVERAGE,
        tenant_id=request.tenant_id,
        recipients=[Recipient(user_id=user_id) for user_id in recipient_ids],
        context={**_leave_context(request), "days_count": str(request.days_count)},
        source_type=LEAVE_SOURCE,
        source_id=request.pk,
    )
    return len(recipient_ids)
