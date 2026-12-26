"""A student leaving gives up their seat (plan decision 13)."""

from __future__ import annotations

import uuid

from django.db import transaction
from django.db.models import Q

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


@transaction.atomic
def end_on_exit(*, student_id: uuid.UUID, actor_id: uuid.UUID) -> None:
    """Make today the last day of every ride that runs past it, whatever its status.

    Pending requests are rejected and rides that have not started are removed. The caller
    holds the student's lock already; taking it again keeps the order if one ever does not.
    """
    lock_student(student_id)
    today = local_date_for(require_current_tenant_id())
    unfinished = (
        StudentTransportAssignment.objects.alive()
        .filter(student_id=student_id)
        .exclude(status=AssignmentStatus.REJECTED)
        .filter(
            Q(status=AssignmentStatus.PENDING)
            | Q(end_date__isnull=True, academic_session__end_date__gte=today)
            | Q(end_date__gt=today)
        )
    )
    route_ids = set(unfinished.values_list("route_id", flat=True))
    if not route_ids:
        return
    # Not `lock_route`: whoever withdraws a student needs no reach over the route.
    list(Route.objects.select_for_update(no_key=True).filter(pk__in=route_ids).order_by("pk"))
    for ride in unfinished.select_for_update(of=("self",)).order_by("pk"):
        if ride.status == AssignmentStatus.PENDING:
            reject_request(ride, note=LEFT, actor_id=actor_id)
        elif ride.start_date > today:
            remove_ride(ride, actor_id=actor_id)
        else:
            set_end(ride, on=today, actor_id=actor_id)
        audit_ride(ride, "student_exit", actor_id=actor_id)
