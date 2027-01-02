"""Giving a route's riders the same ride in the next session (ADR-0087).

The preview and the copy ask the same questions (`assert_may_start`); the copy asks them again
under the locks of every other new ride, so it decides.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING

from django.db import models, transaction

from apps.fees_finance.services import lock_student_charges
from apps.school_organization.models import AcademicSession
from apps.student_management.models import Student
from apps.transport.assignments.riders import riding_on, seats_taken
from apps.transport.assignments.services import (
    BulkOutcome,
    BulkResult,
    Refusal,
    RideConflict,
    RideRefused,
    Stops,
    assert_may_start,
    assign_each,
    lock_students,
    open_rides,
    place,
    read_placement,
)
from apps.transport.models import AssignmentStatus, Route, StudentTransportAssignment
from apps.transport.scope import CampusCheck
from core.tenancy.context import require_current_tenant_id
from core.tenancy.dates import local_date_for

if TYPE_CHECKING:
    from django.db.models import QuerySet


class CopyCheck(models.TextChoices):
    """What copying one rider would do, as things stand."""

    READY = "ready", "Will be copied"
    ALREADY_ASSIGNED = "already_assigned", "Already assigned"
    REFUSED = "refused", "Refused"


@dataclass(frozen=True)
class RiderCheck:
    ride: StudentTransportAssignment  # the old session's
    check: CopyCheck
    code: Refusal | None = None
    message: str | None = None


@dataclass(frozen=True)
class CopyPreview:
    start_date: datetime.date
    session_start_date: datetime.date
    seats_left: int | None  # None: no vehicle, so no cap
    unreachable_riders: int
    riders: list[RiderCheck]


def _last_day_rides(
    route_id: uuid.UUID, session: AcademicSession
) -> QuerySet[StudentTransportAssignment]:
    """Who still rode when the session ended, however long ago that was."""
    rides = StudentTransportAssignment.objects.filter(
        route_id=route_id, academic_session=session, student__deleted_at__isnull=True
    )
    return riding_on(rides, on=session.end_date)


def _stops(ride: StudentTransportAssignment) -> Stops:
    return Stops(ride.pickup_stop_id, ride.drop_stop_id)


def _already_assigned(student_ids: Collection[uuid.UUID], session_id: uuid.UUID) -> set[uuid.UUID]:
    """Those with a ride or request in the new session, on any route. An ended ride counts, so a
    second run does not put back a student who has since left the bus."""
    rides = StudentTransportAssignment.objects.alive().filter(
        student_id__in=student_ids, academic_session_id=session_id
    )
    return set(rides.exclude(status=AssignmentStatus.REJECTED).values_list("student_id", flat=True))


def preview_copy(
    *,
    route: Route,
    source_session: AcademicSession,
    academic_session: AcademicSession,
    start_date: datetime.date | None,
    students: QuerySet[Student],
    actor_id: uuid.UUID,
) -> CopyPreview:
    """What `copy_riders` would do with each rider on their own. Changes and locks nothing.

    Seats are checked one rider at a time: which of them get the last ones depends on who is
    chosen. ``students`` is what the caller reaches; the other riders are only counted.
    """
    start = start_date or max(academic_session.start_date, local_date_for(route.tenant_id))
    rides = list(
        _last_day_rides(route.pk, source_session)
        .select_related("student", "pickup_stop", "drop_stop")
        .order_by("student__first_name", "student__last_name", "student_id")
    )
    student_ids = [ride.student_id for ride in rides]
    reachable = set(students.filter(pk__in=student_ids).values_list("pk", flat=True))
    placement = read_placement(
        reachable,
        route=route,
        seats=route.vehicle.capacity if route.vehicle else None,
        rides=open_rides(academic_session.pk),
        academic_session_id=academic_session.pk,
        start_date=start,
        replace=False,
        actor_id=actor_id,
    )
    done = _already_assigned(reachable, academic_session.pk)

    def check(ride: StudentTransportAssignment) -> RiderCheck:
        if ride.student_id in done:
            return RiderCheck(ride, CopyCheck.ALREADY_ASSIGNED)
        try:
            assert_may_start(ride.student, placement, _stops(ride))
        except (RideRefused, RideConflict) as refused:
            refusal = refused.refusal
            return RiderCheck(ride, CopyCheck.REFUSED, refusal, str(refusal.label))
        return RiderCheck(ride, CopyCheck.READY)

    taken = seats_taken(placement.riders.values())
    return CopyPreview(
        start_date=start,
        session_start_date=academic_session.start_date,
        seats_left=None if placement.seats is None else max(0, placement.seats - taken),
        unreachable_riders=len(student_ids) - len(reachable),
        riders=[check(ride) for ride in rides if ride.student_id in reachable],
    )


@transaction.atomic
def copy_riders(
    *,
    student_ids: Sequence[uuid.UUID],
    students: QuerySet[Student],
    route_id: uuid.UUID,
    source_session: AcademicSession,
    academic_session_id: uuid.UUID,
    start_date: datetime.date,
    actor_id: uuid.UUID,
    assert_reach: CampusCheck,
) -> list[BulkOutcome]:
    """Give each chosen rider the same route and stops in the new session, as `bulk_assign` does.

    A student who no longer has that old ride, or whom the caller does not reach, is `not_found`.
    """
    lock_student_charges(tenant_id=require_current_tenant_id())
    wanted = list(dict.fromkeys(student_ids))
    locked = lock_students(wanted, students)
    locked_ids = [student.pk for student in locked]
    placement = place(
        locked_ids,
        route_id=route_id,
        academic_session_id=academic_session_id,
        start_date=start_date,
        replace=False,
        actor_id=actor_id,
        assert_reach=assert_reach,
    )
    # Read under the locks: a ride ended or copied by someone else meanwhile is seen.
    old_rides = _last_day_rides(route_id, source_session).filter(student_id__in=locked_ids)
    stops = {ride.student_id: _stops(ride) for ride in old_rides}
    outcomes = {
        pk: BulkOutcome(pk, BulkResult.ALREADY_ASSIGNED)
        for pk in _already_assigned(stops, academic_session_id)
    }
    chosen = [student for student in locked if student.pk in stops and student.pk not in outcomes]
    outcomes |= assign_each(chosen, placement, stops)
    return [outcomes.get(pk, BulkOutcome(pk, BulkResult.NOT_FOUND)) for pk in wanted]
