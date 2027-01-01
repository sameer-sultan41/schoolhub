"""Putting students on routes, and taking them off (transport.md §5.4, §11).

Every write locks in one order: student rows by id, route rows by id, vehicle, assignment.
One that starts a ride first takes the school's turn on student charges, as an invoice run does.
The student's row serialises the changes to their rides, the route's the changes to its seats.
"""

from __future__ import annotations

import datetime
import uuid
from collections import defaultdict
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, NamedTuple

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
from apps.transport.assignments.riders import DAY, Span, rider_spans, rides_from, seats_taken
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
    STOP_REMOVED = "stop_removed", "This student's stop is no longer on the route."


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
    #: Only when copying riders: a ride for the new session is there already (ADR-0087).
    ALREADY_ASSIGNED = "already_assigned", "Already assigned"
    REFUSED = "refused", "Refused"
    NOT_FOUND = "not_found", "Not found"


@dataclass(frozen=True)
class BulkOutcome:
    student_id: uuid.UUID
    outcome: BulkResult
    code: Refusal | None = None
    message: str | None = None
    assignment: StudentTransportAssignment | None = None


class Stops(NamedTuple):
    pickup_id: uuid.UUID
    drop_id: uuid.UUID | None  # None: the pickup stop


@dataclass(frozen=True)
class Placement:
    """What one request needs to check any of its students, read once for all of them."""

    route: Route
    live_stop_ids: frozenset[uuid.UUID]
    session: AcademicSession
    start_date: datetime.date
    replace: bool
    status: AssignmentStatus
    seats: int | None  # None: no vehicle, so no cap
    enrolled: frozenset[uuid.UUID]
    open_rides: dict[uuid.UUID, list[StudentTransportAssignment]]  # by student, this session's
    overlapping: dict[uuid.UUID, set[uuid.UUID]]  # by student, rides still on at the new start
    riders: dict[uuid.UUID, list[Span]]  # by student, this route's; grows as seats are given
    unreachable_route_ids: frozenset[uuid.UUID]
    today: datetime.date
    actor_id: uuid.UUID


def open_rides(session_id: uuid.UUID) -> QuerySet[StudentTransportAssignment]:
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


def _enrolled(student_ids: Collection[uuid.UUID], session_id: uuid.UUID) -> frozenset[uuid.UUID]:
    """Those with an active enrollment. A graduate's record stays active; only this closes."""
    rows = StudentEnrollment.objects.alive().filter(
        student_id__in=student_ids,
        academic_session_id=session_id,
        status=EnrollmentStatus.ACTIVE,
    )
    return frozenset(rows.values_list("student_id", flat=True))


def _assert_may_ride(student: Student, route: Route, *, enrolled: bool) -> None:
    if student.status != StudentStatus.ACTIVE:
        raise RideRefused(Refusal.STUDENT_NOT_ACTIVE)
    if not enrolled:
        raise RideRefused(Refusal.NOT_ENROLLED, field="academic_session_id")
    if route.campus_id is not None and route.campus_id != student.campus_id:
        raise RideRefused(Refusal.OTHER_CAMPUS, field="route_id")


def read_placement(
    student_ids: Collection[uuid.UUID],
    *,
    route: Route,
    seats: int | None,
    rides: QuerySet[StudentTransportAssignment],
    academic_session_id: uuid.UUID,
    start_date: datetime.date,
    replace: bool,
    actor_id: uuid.UUID,
    unreachable_route_ids: frozenset[uuid.UUID] = frozenset(),
) -> Placement:
    """Check what does not depend on the student, then read what does. Takes no lock itself:
    ``place`` calls it under the locks, with ``rides`` locking too; a preview without."""
    if route.status != RouteStatus.ACTIVE:
        raise DomainRuleViolation({"route_id": ROUTE_INACTIVE})
    session = AcademicSession.objects.alive().filter(pk=academic_session_id).first()
    if session is None:
        raise Http404("No such session.")
    assert_session_writable(session)
    if not session.start_date <= start_date <= session.end_date:
        raise DomainRuleViolation({"start_date": OUTSIDE_SESSION})

    current: defaultdict[uuid.UUID, list[StudentTransportAssignment]] = defaultdict(list)
    for ride in rides.filter(student_id__in=student_ids).order_by("pk"):
        current[ride.student_id].append(ride)
    overlapping: defaultdict[uuid.UUID, set[uuid.UUID]] = defaultdict(set)
    in_the_way = rides_from(start_date).filter(
        student_id__in=student_ids, start_date__lte=session.end_date
    )
    for student_id, ride_id in in_the_way.values_list("student_id", "pk"):
        overlapping[student_id].add(ride_id)

    today = local_date_for(route.tenant_id)
    riders = rider_spans([route.pk], from_date=max(start_date, today), to_date=session.end_date)
    needs_approval = transport_settings().require_approval
    return Placement(
        route=route,
        live_stop_ids=frozenset(stop.pk for stop in live_stops(route.pk)),
        session=session,
        start_date=start_date,
        replace=replace,
        status=AssignmentStatus.PENDING if needs_approval else AssignmentStatus.ACTIVE,
        seats=seats,
        enrolled=_enrolled(student_ids, session.pk),
        open_rides=dict(current),
        overlapping=dict(overlapping),
        riders=riders[route.pk],
        unreachable_route_ids=unreachable_route_ids,
        today=today,
        actor_id=actor_id,
    )


def place(
    student_ids: Collection[uuid.UUID],
    *,
    route_id: uuid.UUID,
    academic_session_id: uuid.UUID,
    start_date: datetime.date,
    replace: bool,
    actor_id: uuid.UUID,
    assert_reach: CampusCheck,
) -> Placement:
    """Lock the routes and the vehicle, then read the placement.

    The caller holds every student's lock.
    """
    leaving: set[uuid.UUID] = set()
    if replace:
        rides = open_rides(academic_session_id).filter(student_id__in=student_ids)
        leaving = set(rides.values_list("route_id", flat=True))
    route, unreachable = _lock_routes(route_id, leaving, assert_reach)
    # Locked, so a capacity edit waits for this rider or is seen by it.
    seats = (
        Vehicle.objects.select_for_update(no_key=True).get(pk=route.vehicle_id).capacity
        if route.vehicle_id
        else None
    )
    return read_placement(
        student_ids,
        route=route,
        seats=seats,
        rides=open_rides(academic_session_id).select_for_update(),
        academic_session_id=academic_session_id,
        start_date=start_date,
        replace=replace,
        actor_id=actor_id,
        unreachable_route_ids=unreachable,
    )


def _chosen_stops(
    placement: Placement, *, pickup_stop_id: uuid.UUID, drop_stop_id: uuid.UUID | None
) -> Stops:
    """The stops a request names for all its students: a wrong one refuses the request."""
    for field, stop_id in (("pickup_stop_id", pickup_stop_id), ("drop_stop_id", drop_stop_id)):
        if stop_id is not None and stop_id not in placement.live_stop_ids:
            raise DomainRuleViolation({field: STOP_ELSEWHERE})
    return Stops(pickup_stop_id, drop_stop_id)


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


def audit_ride(
    ride: StudentTransportAssignment, action: str, *, actor_id: uuid.UUID, **details: object
) -> None:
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
            **details,
        },
        actor_id=actor_id,
    )


def assert_may_start(student: Student, placement: Placement, stops: Stops) -> None:
    """Every rule for one student's new ride. Changes nothing, so a preview asks it too."""
    _assert_may_ride(student, placement.route, enrolled=student.pk in placement.enrolled)
    if not placement.live_stop_ids.issuperset(pk for pk in stops if pk is not None):
        raise RideRefused(Refusal.STOP_REMOVED, field="pickup_stop_id")

    current = placement.open_rides.get(student.pk, [])
    if current and not placement.replace:
        raise RideConflict(Refusal.ALREADY_RIDING)
    for ride in current:
        if ride.route_id in placement.unreachable_route_ids:
            raise RideConflict(Refusal.CURRENT_RIDE_OUT_OF_REACH)
        if ride.status == AssignmentStatus.ACTIVE and ride.start_date >= placement.start_date:
            raise RideRefused(Refusal.REPLACED_TOO_EARLY, field="start_date")
    if placement.overlapping.get(student.pk, set()) - {ride.pk for ride in current}:
        raise RideRefused(Refusal.OVERLAPS, field="start_date")

    # Without the student's own rides: one they are replacing here shares the new one's seat.
    others = (spans for rider, spans in placement.riders.items() if rider != student.pk)
    if placement.seats is not None and seats_taken(others) >= placement.seats:
        raise RideRefused(Refusal.ROUTE_FULL, field="route_id")


def _leave_current(
    ride: StudentTransportAssignment, placement: Placement
) -> StudentTransportAssignment | None:
    """Make way for the new ride. Returns the ride a request will replace once approved."""
    if ride.status == AssignmentStatus.PENDING:
        reject_request(ride, note="Replaced by a new request.", actor_id=placement.actor_id)
    elif placement.status == AssignmentStatus.PENDING:
        return ride
    else:
        set_end(ride, on=placement.start_date - DAY, actor_id=placement.actor_id)
    audit_ride(ride, "replace", actor_id=placement.actor_id)
    return None


def _assign(student: Student, placement: Placement, stops: Stops) -> StudentTransportAssignment:
    """Check and place one locked student, from what ``place`` read."""
    assert_may_start(student, placement, stops)
    replaces = None
    for ride in placement.open_rides.get(student.pk, []):
        replaces = _leave_current(ride, placement) or replaces

    return StudentTransportAssignment.objects.create(
        tenant_id=placement.route.tenant_id,
        student=student,
        route=placement.route,
        pickup_stop_id=stops.pickup_id,
        drop_stop_id=stops.drop_id,
        academic_session=placement.session,
        start_date=placement.start_date,
        status=placement.status,
        activated_at=timezone.now() if placement.status == AssignmentStatus.ACTIVE else None,
        replaces=replaces,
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

    ``replace`` ends the student's current ride the day before ``start_date``: at once, or
    when the request is approved.
    """
    lock_student_charges(tenant_id=require_current_tenant_id())
    student = lock_student(student_id)
    if student is None:
        raise Http404("No such student.")
    placement = place(
        [student.pk],
        route_id=route_id,
        academic_session_id=academic_session_id,
        start_date=start_date,
        replace=replace,
        actor_id=actor_id,
        assert_reach=assert_reach,
    )
    stops = _chosen_stops(placement, pickup_stop_id=pickup_stop_id, drop_stop_id=drop_stop_id)
    ride = _assign(student, placement, stops)
    _confirm([ride], tenant_id=ride.tenant_id)
    return ride


def lock_students(student_ids: Collection[uuid.UUID], students: QuerySet[Student]) -> list[Student]:
    """Those of ``student_ids`` the caller reaches, locked by id: always before the route, so
    two runs cannot deadlock."""
    reachable = set(students.filter(pk__in=student_ids).values_list("pk", flat=True))
    locked = Student.objects.alive().select_for_update(no_key=True).filter(pk__in=reachable)
    return list(locked.order_by("pk"))


def assign_each(
    students: Sequence[Student], placement: Placement, stops: Mapping[uuid.UUID, Stops]
) -> dict[uuid.UUID, BulkOutcome]:
    """Assign each locked student, one savepoint each: a refusal stops nobody else."""
    outcomes: dict[uuid.UUID, BulkOutcome] = {}
    rides = []
    for student in students:
        try:
            with transaction.atomic():
                ride = _assign(student, placement, stops[student.pk])
        except (RideRefused, RideConflict) as refused:
            outcomes[student.pk] = BulkOutcome(
                student.pk, BulkResult.REFUSED, refused.refusal, str(refused.refusal.label)
            )
        else:
            rides.append(ride)
            seat = (max(ride.start_date, placement.today), placement.session.end_date)
            placement.riders[student.pk] = [seat]
            outcomes[student.pk] = BulkOutcome(student.pk, BulkResult.ASSIGNED, assignment=ride)
    _confirm(rides, tenant_id=placement.route.tenant_id)
    return outcomes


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
    """Put each student on the same route and stops, in id order.

    ``students`` is what the caller reaches; an id outside it is `not_found`. A fault that is
    the same for everyone, such as an inactive route, refuses the whole request.
    """
    lock_student_charges(tenant_id=require_current_tenant_id())
    wanted = list(dict.fromkeys(student_ids))
    locked = lock_students(wanted, students)
    placement = place(
        [student.pk for student in locked],
        route_id=route_id,
        academic_session_id=academic_session_id,
        start_date=start_date,
        replace=replace,
        actor_id=actor_id,
        assert_reach=assert_reach,
    )
    stops = _chosen_stops(placement, pickup_stop_id=pickup_stop_id, drop_stop_id=drop_stop_id)
    outcomes = assign_each(locked, placement, {student.pk: stops for student in locked})
    return [outcomes.get(pk, BulkOutcome(pk, BulkResult.NOT_FOUND)) for pk in wanted]


def lock_rides_of(student_id: uuid.UUID, *, starts_ride: bool = False) -> None:
    """Hold one student's rides still, for a caller that reads one before changing it.

    ``starts_ride``: the change is an approval, which takes the charges lock before any row.
    """
    if starts_ride:
        lock_student_charges(tenant_id=require_current_tenant_id())
    lock_student(student_id)


def _lock_ride(
    assignment: StudentTransportAssignment, assert_reach: CampusCheck
) -> StudentTransportAssignment:
    """The live row, locked after its student and route and checked on the route's campus.

    The route may be deleted since: its past rides can still be corrected.
    """
    lock_student(assignment.student_id)
    lock_route(assignment.route_id, assert_reach, include_deleted=True)
    ride = (
        StudentTransportAssignment.objects.select_for_update()
        .alive()
        .filter(pk=assignment.pk)
        .first()
    )
    if ride is None:
        raise Http404("No such assignment.")
    return ride


def _lock_request(
    request: StudentTransportAssignment, assert_reach: CampusCheck
) -> tuple[StudentTransportAssignment, Route, StudentTransportAssignment | None]:
    """The request, its route, and the ride it replaces if that one still exists, all locked."""
    replaced = request.replaces
    lock_student(request.student_id)
    leaving = {replaced.route_id} if replaced is not None else set()
    route, unreachable = _lock_routes(request.route_id, leaving, assert_reach)
    wanted = [pk for pk in (request.pk, request.replaces_id) if pk is not None]
    rides = StudentTransportAssignment.objects.alive().select_for_update().filter(pk__in=wanted)
    locked = {ride.pk: ride for ride in rides.order_by("pk")}
    ride = locked.pop(request.pk, None)
    if ride is None:
        raise Http404("No such assignment.")
    old = next(iter(locked.values()), None)
    if old is not None and not _still_on(old, ride.start_date):
        old = None
    if old is not None and old.route_id in unreachable:
        raise RideConflict(Refusal.CURRENT_RIDE_OUT_OF_REACH)
    return ride, route, old


def _still_on(ride: StudentTransportAssignment, on: datetime.date) -> bool:
    return ride.end_date is None or ride.end_date >= on


def _take_over(
    ride: StudentTransportAssignment, replaced: StudentTransportAssignment, *, actor_id: uuid.UUID
) -> None:
    """End ``replaced`` the day before ``ride`` starts."""
    if _still_on(replaced, ride.start_date):
        set_end(replaced, on=ride.start_date - DAY, actor_id=actor_id)
        audit_ride(replaced, "replace", actor_id=actor_id)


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
    """Approve or reject a pending request, which already holds its seat.

    Approving also ends the ride it replaces; rejecting leaves that one running.
    """
    if approve:
        lock_student_charges(tenant_id=require_current_tenant_id())
        ride, route, replaced = _lock_request(assignment, assert_reach)
    else:
        ride = _lock_ride(assignment, assert_reach)
    if ride.status != AssignmentStatus.PENDING:
        raise Conflict(NOT_PENDING)
    if ride.created_by == actor_id:
        raise PermissionDenied(OWN_REQUEST)
    if not approve:
        reject_request(ride, note=note, actor_id=actor_id)
        return ride

    # The school may have changed since the request was made.
    session = ride.academic_session
    assert_session_writable(session)
    if route.status != RouteStatus.ACTIVE:
        raise DomainRuleViolation({"route_id": ROUTE_INACTIVE})
    enrolled = ride.student_id in _enrolled([ride.student_id], session.pk)
    _assert_may_ride(ride.student, route, enrolled=enrolled)
    # Nobody rides, or is billed, for days before the approval.
    ride.start_date = max(ride.start_date, local_date_for(ride.tenant_id))
    if ride.start_date > session.end_date:
        raise DomainRuleViolation({"start_date": OUTSIDE_SESSION})
    if replaced is not None:
        _take_over(ride, replaced, actor_id=actor_id)
    now = timezone.now()
    ride.status = AssignmentStatus.ACTIVE
    ride.activated_at = ride.decided_at = now
    ride.decided_by = ride.updated_by = actor_id
    ride.decision_note = note
    ride.save(
        update_fields=[
            "status",
            "start_date",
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
