"""What other modules may ask transport (ADR-0013). Reads only."""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Collection
from dataclasses import dataclass
from decimal import Decimal

from django.db import models

from apps.transport.assignments.riders import monthly_fee, rides_from
from apps.transport.drivers.services import still_drives
from apps.transport.models import (
    AssignmentStatus,
    StudentTransportAssignment,
    VehicleStatus,
)
from apps.transport.scope import ASSIGNMENT_SCOPE, ASSIGNMENT_VIEW, narrow_assignments
from core.rbac.permissions import RbacUser, scope_queryset

RIDE_VIEW_KEY = ASSIGNMENT_VIEW


class FamilyRideState(models.TextChoices):
    """A ride as a family reads it on a day, from its dates and not from `status` alone."""

    ACTIVE = "active", "Riding"
    ENDING = "ending", "Riding until a set last day"
    UPCOMING = "upcoming", "Starts later"
    PENDING = "pending", "Waiting for the school's approval"


@dataclass(frozen=True)
class FamilyRide:
    id: uuid.UUID
    state: FamilyRideState
    replaces_current: bool
    route_name: str
    route_shift: str
    pickup_stop_name: str
    pickup_time: datetime.time | None
    drop_stop_name: str
    drop_time: datetime.time | None
    vehicle_registration_no: str | None
    driver_name: str | None
    monthly_fee: Decimal | None
    start_date: datetime.date
    end_date: datetime.date | None


def family_rides(
    user: RbacUser, *, student_ids: Collection[uuid.UUID], on: datetime.date
) -> dict[uuid.UUID, list[FamilyRide]]:
    """Per student, the rides and requests the caller may read that are not over on ``on``.

    The same rows `/student-transport-assignments` gives the caller. Rides come first, by
    first day, then requests. One query however many students.
    """
    found: dict[uuid.UUID, list[FamilyRide]] = {student_id: [] for student_id in student_ids}
    readable = scope_queryset(
        rides_from(on).filter(student_id__in=found),
        user,
        permission=ASSIGNMENT_VIEW,
        **ASSIGNMENT_SCOPE,
    )
    rows = (
        narrow_assignments(readable, user)
        .select_related(
            "route__vehicle", "route__driver__staff", "pickup_stop", "drop_stop", "academic_session"
        )
        .order_by("start_date", "id")
    )
    rides = sorted(rows, key=lambda ride: ride.status == AssignmentStatus.PENDING)
    running = {ride.pk for ride in rides if ride.status != AssignmentStatus.PENDING}
    for ride in rides:
        found[ride.student_id].append(
            _as_family_ride(ride, on=on, replaces_current=ride.replaces_id in running)
        )
    return found


def _as_family_ride(
    ride: StudentTransportAssignment, *, on: datetime.date, replaces_current: bool
) -> FamilyRide:
    route, pickup, drop = ride.route, ride.pickup_stop, ride.drop_stop or ride.pickup_stop
    is_request = ride.status == AssignmentStatus.PENDING
    ends_early = ride.end_date is not None and ride.end_date < ride.academic_session.end_date
    if is_request:
        state = FamilyRideState.PENDING
    elif ride.start_date > on:
        state = FamilyRideState.UPCOMING
    else:
        state = FamilyRideState.ENDING if ends_early else FamilyRideState.ACTIVE

    # A family learns who drives, and in what, once its seat is confirmed.
    vehicle = None if is_request else route.vehicle
    driver = None if is_request else route.driver
    return FamilyRide(
        id=ride.pk,
        state=state,
        replaces_current=is_request and replaces_current,
        route_name=route.name,
        route_shift=route.shift,
        pickup_stop_name=pickup.name,
        pickup_time=pickup.pickup_time,
        drop_stop_name=drop.name,
        drop_time=drop.drop_time,
        vehicle_registration_no=(
            vehicle.registration_no if vehicle and vehicle.status == VehicleStatus.ACTIVE else None
        ),
        driver_name=driver.staff.full_name.strip() if driver and still_drives(driver) else None,
        monthly_fee=monthly_fee(ride),
        start_date=ride.start_date,
        end_date=ride.end_date if ends_early else None,
    )
