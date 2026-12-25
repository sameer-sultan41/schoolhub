"""Putting students on routes, and taking them off (transport.md §5.4, §11).

Every write locks in one order: student rows by id, route rows by id, vehicle, assignment.
One that starts a ride first takes the school's turn on student charges, as an invoice run does.
The student's row serialises the changes to their rides, the route's the changes to its seats.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING

from django.db import models, transaction
from django.http import Http404
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from apps.fees_finance.services import lock_student_charges
from apps.school_organization.models import AcademicSession
from apps.school_organization.services import assert_session_writable
from apps.student_management.models import (
    EnrollmentStatus,
    Student,
    StudentEnrollment,
    StudentStatus,
)
from apps.student_management.services import lock_student
from apps.transport import notifications
from apps.transport.assignments.riders import DAY, rides_from, route_rider_counts
from apps.transport.charges import assert_not_invoiced, cancel_pending_ride_charges
from apps.transport.models import (
    AssignmentStatus,
    Route,
    RouteStatus,
    StudentTransportAssignment,
    Vehicle,
)
from apps.transport.route_stops.services import live_stops, lock_route
from apps.transport.scope import CampusCheck
from apps.transport.settings.services import transport_settings
from core.api.exceptions import Conflict, DomainRuleViolation
from core.audit.services import record_system_audit
from core.tenancy.context import require_current_tenant_id
from core.tenancy.dates import local_date_for

if TYPE_CHECKING:
    from django.db.models import QuerySet

BULK_ASSIGN_MAX = 100
OPEN_STATUSES = (AssignmentStatus.PENDING, AssignmentStatus.ACTIVE)

ROUTE_INACTIVE = "This route is switched off."
STOP_ELSEWHERE = "This stop is not on the chosen route."
OUTSIDE_SESSION = "The start date must fall in the academic session."
END_BEFORE_START = "The last day cannot be before the first."
END_AFTER_SESSION = "The last day cannot be after the academic session ends."
NOT_RUNNING = "Only an active ride can be ended. An ended one can only be cut shorter."
NOT_PENDING = "This request has already been decided."
OWN_REQUEST = "Someone other than the person who asked must decide this request."


class Refusal(models.TextChoices):
    """Why one student cannot be put on the route; the label is the message."""

    STUDENT_NOT_ACTIVE = "student_not_active", "This student's record is not active."
    NOT_ENROLLED = "not_enrolled", "This student is not enrolled in the chosen session."
    OTHER_CAMPUS = "other_campus", "This route serves another campus."
    ALREADY_RIDING = (
        "already_riding",
        "This student already has a ride or a request for this session. Replace or end it first.",
    )
    CURRENT_RIDE_OUT_OF_REACH = (
        "current_ride_out_of_reach",
        "This student's current ride is on a route you cannot change. Ask for it to be ended.",
    )
    REPLACED_TOO_EARLY = (
        "replaced_too_early",
        "The new ride must start after the current one did. Delete the current one if it is wrong.",
    )
    OVERLAPS = "overlaps", "The new ride must start after the previous one ends."
    ROUTE_FULL = "route_full", "Every seat on this route is taken."


class RideRefused(DomainRuleViolation):
    """422 for one student; a bulk run reports it and goes on."""

    def __init__(self, refusal: Refusal, *, field: str = "non_field") -> None:
        super().__init__({field: str(refusal.label)})
        self.refusal = refusal


class RideConflict(Conflict):
    """409 for one student whose rides are in the way."""

    def __init__(self, refusal: Refusal) -> None:
        super().__init__(str(refusal.label))
        self.refusal = refusal


class BulkResult(models.TextChoices):
    ASSIGNED = "assigned", "Assigned"
    REFUSED = "refused", "Refused"
    NOT_FOUND = "not_found", "Not found"


@dataclass(frozen=True)
class BulkOutcome:
    student_id: uuid.UUID
    outcome: BulkResult
    code: Refusal | None = None
    message: str | None = None
    assignment: StudentTransportAssignment | None = None


@dataclass(frozen=True)
class _Placement:
    """What is the same for every student of one request, read under the locks."""

    route: Route
    pickup_stop_id: uuid.UUID
    drop_stop_id: uuid.UUID | None
    session: AcademicSession
    start_date: datetime.date
    replace: bool
    status: AssignmentStatus
    seats: int | None  # None: no vehicle, so no cap
    unreachable_route_ids: frozenset[uuid.UUID]
    today: datetime.date
    actor_id: uuid.UUID


def _open_rides(session_id: uuid.UUID) -> QuerySet[StudentTransportAssignment]:
    return StudentTransportAssignment.objects.alive().filter(
        academic_session_id=session_id, status__in=OPEN_STATUSES
    )


def _lock_routes(
    route_id: uuid.UUID, others: Collection[uuid.UUID], assert_reach: CampusCheck
) -> tuple[Route, frozenset[uuid.UUID]]:
    """Lock the chosen route and the routes being left, by id; also returns those of the
    latter the caller may not change."""
    locked: dict[uuid.UUID, Route] = {}
    unreachable = set()
    for pk in sorted({route_id, *others}):
        try:
            locked[pk] = lock_route(pk, assert_reach)
        except Http404, PermissionDenied:
            if pk == route_id:
                raise
            unreachable.add(pk)
    return locked[route_id], frozenset(unreachable)


def _place(
    student_ids: Collection[uuid.UUID],
    *,
    route_id: uuid.UUID,
    pickup_stop_id: uuid.UUID,
    drop_stop_id: uuid.UUID | None,
    academic_session_id: uuid.UUID,
    start_date: datetime.date,
    replace: bool,
    actor_id: uuid.UUID,
    assert_reach: CampusCheck,
) -> _Placement:
    """Lock the routes and the vehicle, then check what does not depend on the student.

    The caller holds every student's lock.
    """
    leaving: set[uuid.UUID] = set()
    if replace:
        rides = _open_rides(academic_session_id).filter(student_id__in=student_ids)
        leaving = set(rides.values_list("route_id", flat=True))
    route, unreachable = _lock_routes(route_id, leaving, assert_reach)
    # Locked, so a capacity edit waits for this rider or is seen by it.
    seats = (
        Vehicle.objects.select_for_update(no_key=True).get(pk=route.vehicle_id).capacity
        if route.vehicle_id
        else None
    )

    if route.status != RouteStatus.ACTIVE:
        raise DomainRuleViolation({"route_id": ROUTE_INACTIVE})
    stops = {stop.pk for stop in live_stops(route.pk)}
    for field, stop_id in (("pickup_stop_id", pickup_stop_id), ("drop_stop_id", drop_stop_id)):
        if stop_id is not None and stop_id not in stops:
            raise DomainRuleViolation({field: STOP_ELSEWHERE})
    session = AcademicSession.objects.alive().filter(pk=academic_session_id).first()
    if session is None:
        raise Http404("No such session.")
    assert_session_writable(session)
    if not session.start_date <= start_date <= session.end_date:
        raise DomainRuleViolation({"start_date": OUTSIDE_SESSION})

    needs_approval = transport_settings().require_approval
    return _Placement(
        route=route,
        pickup_stop_id=pickup_stop_id,
        drop_stop_id=drop_stop_id,
        session=session,
        start_date=start_date,
        replace=replace,
        status=AssignmentStatus.PENDING if needs_approval else AssignmentStatus.ACTIVE,
        seats=seats,
        unreachable_route_ids=unreachable,
        today=local_date_for(route.tenant_id),
        actor_id=actor_id,
    )


def reject_request(ride: StudentTransportAssignment, *, note: str, actor_id: uuid.UUID) -> None:
    ride.status = AssignmentStatus.REJECTED
    ride.decided_by = ride.updated_by = actor_id
    ride.decided_at = timezone.now()
    ride.decision_note = note
    ride.save(
        update_fields=[
            "status",
            "decided_by",
            "decided_at",
            "decision_note",
            "updated_by",
            "updated_at",
        ]
    )


def set_end(ride: StudentTransportAssignment, *, on: datetime.date, actor_id: uuid.UUID) -> None:
    ride.end_date = on
    ride.status = AssignmentStatus.ENDED
    ride.updated_by = actor_id
    ride.save(update_fields=["end_date", "status", "updated_by", "updated_at"])


def remove_ride(ride: StudentTransportAssignment, *, actor_id: uuid.UUID) -> None:
    cancel_pending_ride_charges(ride, actor_id=actor_id)
    ride.deleted_at = timezone.now()
    ride.updated_by = actor_id
    ride.save(update_fields=["deleted_at", "updated_by", "updated_at"])


def audit_ride(ride: StudentTransportAssignment, action: str, *, actor_id: uuid.UUID) -> None:
    """A ride changed by something other than a request about that ride."""
    record_system_audit(
        ride.tenant_id,
        action,
        ride,
        context={
            "student_id": ride.student_id,
            "route_id": ride.route_id,
            "status": ride.status,
            "end_date": ride.end_date,
        },
        actor_id=actor_id,
    )


def _leave_current(ride: StudentTransportAssignment, placement: _Placement) -> None:
    """End the current ride the day before the new one, or withdraw a pending request."""
    if ride.route_id in placement.unreachable_route_ids:
        raise RideConflict(Refusal.CURRENT_RIDE_OUT_OF_REACH)
    if ride.status == AssignmentStatus.PENDING:
        reject_request(ride, note="Replaced by a new request.", actor_id=placement.actor_id)
    elif ride.start_date >= placement.start_date:
        raise RideRefused(Refusal.REPLACED_TOO_EARLY, field="start_date")
    else:
        set_end(ride, on=placement.start_date - DAY, actor_id=placement.actor_id)
    audit_ride(ride, "replace", actor_id=placement.actor_id)


def _assign(student: Student, placement: _Placement) -> StudentTransportAssignment:
    """Check and place one locked student."""
    route, session = placement.route, placement.session
    if student.status != StudentStatus.ACTIVE:
        raise RideRefused(Refusal.STUDENT_NOT_ACTIVE)
    # A graduate's record stays active; only their enrollment closes.
    enrolled = StudentEnrollment.objects.alive().filter(
        student=student, academic_session=session, status=EnrollmentStatus.ACTIVE
    )
    if not enrolled.exists():
        raise RideRefused(Refusal.NOT_ENROLLED, field="academic_session_id")
    if route.campus_id is not None and route.campus_id != student.campus_id:
        raise RideRefused(Refusal.OTHER_CAMPUS, field="route_id")

    current = _open_rides(session.pk).select_for_update().filter(student=student).first()
    if current is not None:
        if not placement.replace:
            raise RideConflict(Refusal.ALREADY_RIDING)
        _leave_current(current, placement)
    in_the_way = rides_from(placement.start_date).filter(
        student=student, start_date__lte=session.end_date
    )
    if in_the_way.exists():
        raise RideRefused(Refusal.OVERLAPS, field="start_date")

    if placement.seats is not None:
        taken = route_rider_counts(
            [route.pk],
            from_date=max(placement.start_date, placement.today),
            to_date=session.end_date,
        )[route.pk]
        if taken >= placement.seats:
            raise RideRefused(Refusal.ROUTE_FULL, field="route_id")

    return StudentTransportAssignment.objects.create(
        tenant_id=route.tenant_id,
        student=student,
        route=route,
        pickup_stop_id=placement.pickup_stop_id,
        drop_stop_id=placement.drop_stop_id,
        academic_session=session,
        start_date=placement.start_date,
        status=placement.status,
        activated_at=timezone.now() if placement.status == AssignmentStatus.ACTIVE else None,
        created_by=placement.actor_id,
        updated_by=placement.actor_id,
    )


def _confirm(rides: Sequence[StudentTransportAssignment], *, tenant_id: uuid.UUID) -> None:
    """A pending request is confirmed when it is approved, not before."""
    notifications.assignments_confirmed(
        tenant_id=tenant_id,
        assignment_ids=[ride.pk for ride in rides if ride.status == AssignmentStatus.ACTIVE],
    )


@transaction.atomic
def assign_transport(
    *,
    student_id: uuid.UUID,
    route_id: uuid.UUID,
    pickup_stop_id: uuid.UUID,
    drop_stop_id: uuid.UUID | None,
    academic_session_id: uuid.UUID,
    start_date: datetime.date,
    replace: bool,
    actor_id: uuid.UUID,
    assert_reach: CampusCheck,
) -> StudentTransportAssignment:
    """Give a student a seat, or a pending request for one when the school approves rides.

    ``replace`` first ends the student's current ride the day before ``start_date``.
    """
    lock_student_charges(tenant_id=require_current_tenant_id())
    student = lock_student(student_id)
    if student is None:
        raise Http404("No such student.")
    placement = _place(
        [student.pk],
        route_id=route_id,
        pickup_stop_id=pickup_stop_id,
        drop_stop_id=drop_stop_id,
        academic_session_id=academic_session_id,
        start_date=start_date,
        replace=replace,
        actor_id=actor_id,
        assert_reach=assert_reach,
    )
    ride = _assign(student, placement)
    _confirm([ride], tenant_id=ride.tenant_id)
    return ride


@transaction.atomic
def bulk_assign(
    *,
    student_ids: Sequence[uuid.UUID],
    students: QuerySet[Student],
    route_id: uuid.UUID,
    pickup_stop_id: uuid.UUID,
    drop_stop_id: uuid.UUID | None,
    academic_session_id: uuid.UUID,
    start_date: datetime.date,
    replace: bool,
    actor_id: uuid.UUID,
    assert_reach: CampusCheck,
) -> list[BulkOutcome]:
    """Put each student on the same route and stops, one savepoint each, in id order.

    ``students`` is what the caller reaches; an id outside it is `not_found`. A fault that is
    the same for everyone, such as an inactive route, refuses the whole request. Every student
    is locked before the route, so two runs cannot deadlock.
    """
    lock_student_charges(tenant_id=require_current_tenant_id())
    wanted = list(dict.fromkeys(student_ids))
    reachable = set(students.filter(pk__in=wanted).values_list("pk", flat=True))
    locked = list(
        Student.objects.alive().select_for_update().filter(pk__in=reachable).order_by("pk")
    )
    placement = _place(
        [student.pk for student in locked],
        route_id=route_id,
        pickup_stop_id=pickup_stop_id,
        drop_stop_id=drop_stop_id,
        academic_session_id=academic_session_id,
        start_date=start_date,
        replace=replace,
        actor_id=actor_id,
        assert_reach=assert_reach,
    )
    outcomes: dict[uuid.UUID, BulkOutcome] = {}
    rides = []
    for student in locked:
        try:
            with transaction.atomic():
                ride = _assign(student, placement)
        except (RideRefused, RideConflict) as refused:
            outcomes[student.pk] = BulkOutcome(
                student.pk, BulkResult.REFUSED, refused.refusal, str(refused.refusal.label)
            )
        else:
            rides.append(ride)
            outcomes[student.pk] = BulkOutcome(student.pk, BulkResult.ASSIGNED, assignment=ride)
    _confirm(rides, tenant_id=placement.route.tenant_id)
    return [outcomes.get(pk, BulkOutcome(pk, BulkResult.NOT_FOUND)) for pk in wanted]


def _lock_ride(
    assignment: StudentTransportAssignment, assert_reach: CampusCheck
) -> StudentTransportAssignment:
    """The live row, locked after its student and route and checked on the route's campus."""
    lock_student(assignment.student_id)
    lock_route(assignment.route_id, assert_reach)
    ride = (
        StudentTransportAssignment.objects.select_for_update()
        .alive()
        .filter(pk=assignment.pk)
        .first()
    )
    if ride is None:
        raise Http404("No such assignment.")
    return ride


@transaction.atomic
def end_assignment(
    *,
    assignment: StudentTransportAssignment,
    end_date: datetime.date,
    actor_id: uuid.UUID,
    assert_reach: CampusCheck,
) -> StudentTransportAssignment:
    """Set the last day ridden. The seat is held until then."""
    ride = _lock_ride(assignment, assert_reach)
    shortens = ride.end_date is not None and end_date < ride.end_date
    if ride.status != AssignmentStatus.ACTIVE and not (
        ride.status == AssignmentStatus.ENDED and shortens
    ):
        raise Conflict(NOT_RUNNING)
    if end_date < ride.start_date:
        raise DomainRuleViolation({"end_date": END_BEFORE_START})
    if end_date > ride.academic_session.end_date:
        raise DomainRuleViolation({"end_date": END_AFTER_SESSION})
    set_end(ride, on=end_date, actor_id=actor_id)
    notifications.assignment_ended(tenant_id=ride.tenant_id, assignment_id=ride.pk)
    return ride


@transaction.atomic
def delete_assignment(
    *, assignment: StudentTransportAssignment, actor_id: uuid.UUID, assert_reach: CampusCheck
) -> None:
    """Remove a ride entered by mistake, as if it had never been. `:end` is for a real one."""
    ride = _lock_ride(assignment, assert_reach)
    assert_not_invoiced(ride)
    remove_ride(ride, actor_id=actor_id)


@transaction.atomic
def decide_assignment(
    *,
    assignment: StudentTransportAssignment,
    approve: bool,
    note: str,
    actor_id: uuid.UUID,
    assert_reach: CampusCheck,
) -> StudentTransportAssignment:
    """Approve or reject a pending request, which already holds its seat."""
    if approve:
        lock_student_charges(tenant_id=require_current_tenant_id())
    ride = _lock_ride(assignment, assert_reach)
    if ride.status != AssignmentStatus.PENDING:
        raise Conflict(NOT_PENDING)
    if ride.created_by == actor_id:
        raise PermissionDenied(OWN_REQUEST)
    if not approve:
        reject_request(ride, note=note, actor_id=actor_id)
        return ride
    assert_session_writable(ride.academic_session)
    now = timezone.now()
    ride.status = AssignmentStatus.ACTIVE
    ride.activated_at = ride.decided_at = now
    ride.decided_by = ride.updated_by = actor_id
    ride.decision_note = note
    ride.save(
        update_fields=[
            "status",
            "activated_at",
            "decided_at",
            "decided_by",
            "decision_note",
            "updated_by",
            "updated_at",
        ]
    )
    _confirm([ride], tenant_id=ride.tenant_id)
    return ride
