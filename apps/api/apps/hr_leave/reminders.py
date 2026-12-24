"""Escalation and coverage notices (hr-leave.md §12), read-only over the leave tables.

Both are pure reads of `LeaveRequest` and `LeaveApproval` (rows change only through
`attendance.services`, ADR-0013); the only write is the notification. The callers bind the
tenant (`send_escalations` and `send_coverage_notices` do it for the daily sweep).

An escalation is due on each positive multiple of `hr_settings().escalation_days` since the
current step became current: the previous step's decision date, else the request's creation
date, read in the school's timezone. The daily beat runs once a day, so a due day notifies
once.

HR's recipients are `leave_requests.services.hr_recipients`: holders of
`hr.leave-request.manage` whose scope reaches the subject's campus, as for decision notices.
Escalation adds the step's eligible approvers; coverage adds the subject's `reports_to` user.

Each notice runs in its own savepoint: one that fails is rolled back and logged, and the sweep
goes on to the next.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from collections.abc import Callable
from functools import partial
from zoneinfo import ZoneInfo

from django.db import transaction
from django.utils import timezone

from apps.attendance.models import LeaveApproval, LeaveRequest, LeaveStatus
from apps.hr_leave import notifications
from apps.hr_leave.leave_requests.eligibility import (
    alive_approvals,
    current_step,
    subject_of,
)
from apps.hr_leave.leave_requests.services import hr_recipients
from apps.hr_leave.leave_requests.steps import eligible_user_ids, manager_user_id
from apps.hr_leave.settings.services import hr_settings
from core.tenancy.context import tenant_atomic
from core.tenancy.dates import local_date_for, zone_for

logger = logging.getLogger(__name__)


def _staff_requests():
    return (
        LeaveRequest.objects.alive()
        .filter(staff__isnull=False)
        .select_related("staff", "leave_type")
    )


def _became_current(request: LeaveRequest, step: LeaveApproval, zone: ZoneInfo) -> datetime.date:
    previous = [
        earlier.decided_at
        for earlier in request.approvals.all()
        if earlier.level < step.level and earlier.decided_at is not None
    ]
    return timezone.localdate(max(previous) if previous else request.created_at, timezone=zone)


def due_escalations(today: datetime.date, zone: ZoneInfo) -> list[LeaveApproval]:
    """Pending current steps whose wait is a positive multiple of the escalation days.

    ``today`` is the school's date and ``zone`` its timezone.
    """
    every = hr_settings().escalation_days
    due = []
    pending = (
        _staff_requests()
        .filter(status=LeaveStatus.PENDING)
        .prefetch_related(alive_approvals())
        .order_by("created_at", "pk")
    )
    for request in pending:
        step = current_step(request)
        if step is None:
            continue
        waited = (today - _became_current(request, step, zone)).days
        if waited > 0 and waited % every == 0:
            due.append(step)
    return due


def coverage_today(today: datetime.date) -> list[LeaveRequest]:
    """Approved staff requests starting ``today``, oldest first."""
    return list(
        _staff_requests()
        .filter(status=LeaveStatus.APPROVED, start_date=today)
        .order_by("created_at", "pk")
    )


def _excluding_people_of(request: LeaveRequest, user_ids: set[uuid.UUID]) -> list[uuid.UUID]:
    """``user_ids`` without the subject and the submitter, in a stable order."""
    own = {subject_of(request).user_id, request.submitted_by}
    return sorted(user_ids - own)


def _in_savepoint(send: Callable[[], int], request: LeaveRequest) -> int:
    """Run one notice in a savepoint; a failure rolls back that notice only and counts 0."""
    try:
        with transaction.atomic():
            return send()
    except Exception:
        logger.exception(
            "the reminder failed for staff leave request %s in tenant %s",
            request.pk,
            request.tenant_id,
        )
        return 0


def send_escalations(*, tenant_id: uuid.UUID, today: datetime.date | None = None) -> int:
    """Notify for every escalation due today in one school; returns the notices sent."""
    zone = zone_for(tenant_id)
    today = today or timezone.localdate(timezone=zone)
    sent = 0
    with tenant_atomic(tenant_id):
        for step in due_escalations(today, zone):
            sent += _in_savepoint(partial(_escalate, step, today, zone), step.leave_request)
    return sent


def _escalate(step: LeaveApproval, today: datetime.date, zone: ZoneInfo) -> int:
    request = step.leave_request
    waited = (today - _became_current(request, step, zone)).days
    recipients = _excluding_people_of(
        request, set(eligible_user_ids(step, request)) | set(hr_recipients(request))
    )
    return notifications.notify_leave_escalation(
        request=request, approval=step, recipient_ids=recipients, days_waiting=waited
    )


def send_coverage_notices(*, tenant_id: uuid.UUID, today: datetime.date | None = None) -> int:
    """Notify for every approved leave starting today in one school; returns the notices sent."""
    today = today or local_date_for(tenant_id)
    sent = 0
    with tenant_atomic(tenant_id):
        for request in coverage_today(today):
            sent += _in_savepoint(partial(_cover, request), request)
    return sent


def _cover(request: LeaveRequest) -> int:
    recipients = set(hr_recipients(request))
    manager = manager_user_id(request)
    if manager is not None:
        recipients.add(manager)
    return notifications.notify_leave_coverage(
        request=request, recipient_ids=_excluding_people_of(request, recipients)
    )
