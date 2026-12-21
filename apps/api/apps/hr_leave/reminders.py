"""Escalation and coverage notices (hr-leave.md §12), read-only over the leave tables.

Both are pure reads of `LeaveRequest` and `LeaveApproval` (rows change only through
`attendance.services`, ADR-0013); the only write is the notification. The callers bind the
tenant (`send_escalations` and `send_coverage_notices` do it for the daily sweep).

An escalation is due on each positive multiple of `hr_settings().escalation_days` since the
current step became current: the previous step's decision date, else the request's creation
date. The daily beat runs once a day, so a due day notifies once.

HR's recipients are `leave_requests.services.hr_recipients`: holders of
`hr.leave-request.manage` whose scope reaches the subject's campus, as for decision notices.
Escalation adds the step's eligible approvers; coverage adds the subject's `reports_to` user.
"""

from __future__ import annotations

import datetime
import uuid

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


def _staff_requests():
    return (
        LeaveRequest.objects.alive()
        .filter(staff__isnull=False)
        .select_related("staff", "leave_type")
    )


def _became_current(request: LeaveRequest, step: LeaveApproval) -> datetime.date:
    previous = [
        earlier.decided_at
        for earlier in request.approvals.all()
        if earlier.level < step.level and earlier.decided_at is not None
    ]
    return timezone.localdate(max(previous) if previous else request.created_at)


def due_escalations(today: datetime.date) -> list[LeaveApproval]:
    """Pending current steps whose wait is a positive multiple of the escalation days."""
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
        waited = (today - _became_current(request, step)).days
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


def send_escalations(*, tenant_id: uuid.UUID, today: datetime.date | None = None) -> int:
    """Notify for every escalation due today in one school; returns the notices sent."""
    today = today or timezone.localdate()
    sent = 0
    with tenant_atomic(tenant_id):
        for step in due_escalations(today):
            request = step.leave_request
            waited = (today - _became_current(request, step)).days
            recipients = _excluding_people_of(
                request, set(eligible_user_ids(step, request)) | set(hr_recipients(request))
            )
            sent += notifications.notify_leave_escalation(
                request=request, approval=step, recipient_ids=recipients, days_waiting=waited
            )
    return sent


def send_coverage_notices(*, tenant_id: uuid.UUID, today: datetime.date | None = None) -> int:
    """Notify for every approved leave starting today in one school; returns the notices sent."""
    today = today or timezone.localdate()
    sent = 0
    with tenant_atomic(tenant_id):
        for request in coverage_today(today):
            recipients = set(hr_recipients(request))
            manager = manager_user_id(request)
            if manager is not None:
                recipients.add(manager)
            sent += notifications.notify_leave_coverage(
                request=request, recipient_ids=_excluding_people_of(request, recipients)
            )
    return sent
