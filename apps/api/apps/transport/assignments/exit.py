"""A student leaving gives up their seat (plan decision 13)."""

from __future__ import annotations

import datetime
import uuid

from django.db import transaction
from django.db.models import Q

from apps.student_management.models import StudentEnrollment
from apps.student_management.services import lock_student
from apps.transport.assignments.services import (
    audit_ride,
    reject_request,
    remove_ride,
    set_end,
)
from apps.transport.models import AssignmentStatus, Route, StudentTransportAssignment
from core.tenancy.context import require_current_tenant_id
from core.tenancy.dates import local_date_for

LEFT = "The student left the school."
# A mistyped year is about 365 days off; a leaving date recorded late is weeks off.
MAX_LATE_DAYS = 183


@transaction.atomic
def end_on_exit(
    *, student_id: uuid.UUID, actor_id: uuid.UUID, left_on: datetime.date | None = None
) -> None:
    """Make the leaving date the last day of every ride that runs past it.

    Today is used instead when that date is in the future, or looks mistyped (`_last_day`).

    Pending requests are rejected, and rides that start after that day are removed, ended ones
    too. What was already invoiced stays invoiced. The caller holds the student's lock already;
    taking it again keeps the order if one ever does not.
    """
    lock_student(student_id)
    last_day = _last_day(student_id, left_on)
    unfinished = (
        StudentTransportAssignment.objects.alive()
        .filter(student_id=student_id)
        .exclude(status=AssignmentStatus.REJECTED)
        .filter(
            Q(status=AssignmentStatus.PENDING)
            | Q(end_date__isnull=True, academic_session__end_date__gte=last_day)
            | Q(end_date__gt=last_day)
        )
    )
    route_ids = set(unfinished.values_list("route_id", flat=True))
    if not route_ids:
        return
    # Not `lock_route`: whoever withdraws a student needs no reach over the route.
    list(Route.objects.select_for_update(no_key=True).filter(pk__in=route_ids).order_by("pk"))
    for ride in unfinished.select_for_update(of=("self",)).order_by("pk"):
        previous_end_date = ride.end_date
        removed = ride.status != AssignmentStatus.PENDING and ride.start_date > last_day
        if ride.status == AssignmentStatus.PENDING:
            reject_request(ride, note=LEFT, actor_id=actor_id)
        elif removed:
            remove_ride(ride, actor_id=actor_id)
        else:
            set_end(ride, on=last_day, actor_id=actor_id)
        audit_ride(
            ride,
            "student_exit",
            actor_id=actor_id,
            start_date=ride.start_date,
            previous_end_date=previous_end_date,
            last_day=last_day,
            removed=removed,
        )


def _last_day(student_id: uuid.UUID, left_on: datetime.date | None) -> datetime.date:
    """The leaving date. Today when there is none, when it is in the future, or when it is both
    before the latest enrollment to have started and more than `MAX_LATE_DAYS` ago: using a
    mistyped year would remove the rides since."""
    today = local_date_for(require_current_tenant_id())
    if left_on is None or left_on >= today:
        return today
    if (today - left_on).days <= MAX_LATE_DAYS:
        return left_on
    enrolled_on = (
        StudentEnrollment.objects.alive()
        .filter(student_id=student_id, enrollment_date__lte=today)
        .order_by("-enrollment_date")
        .values_list("enrollment_date", flat=True)
        .first()
    )
    if enrolled_on is not None and left_on < enrolled_on:
        return today
    return left_on
