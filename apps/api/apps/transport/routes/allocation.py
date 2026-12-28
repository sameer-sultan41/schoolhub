"""Who and what runs a route: `:allocate`, and whether a route is covered on a day (§5.5)."""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Collection

from django.db import models, transaction

from apps.transport.assignments.riders import route_rider_counts
from apps.transport.drivers.services import Unavailable, unavailable_reasons
from apps.transport.models import (
    Driver,
    Route,
    RouteStatus,
    TransportRole,
    Vehicle,
    VehicleStatus,
)
from core.api.exceptions import DomainRuleViolation

VEHICLE_NOT_ACTIVE = "Only an active vehicle can run a route."
TOO_FEW_SEATS = "This vehicle has {seats} seats and the route has {riders} riders."
NEEDS_DRIVER_ROLE = "Only someone registered as a driver can drive a route."
MOVED = "This record has moved to a campus you cannot use. Choose another."
SAME_PERSON = "The attendant and the driver must be two people."
UNAVAILABLE = {
    Unavailable.INACTIVE: "This transport record is inactive.",
    Unavailable.STAFF_EXITED: "This staff member has left the school.",
    Unavailable.LICENSE_EXPIRED: "This driver's licence has expired.",
    Unavailable.ON_LEAVE: "This staff member is on leave today.",
}


class UncoveredReason(models.TextChoices):
    """Why a route cannot run on a day as it is allocated."""

    NO_VEHICLE = "no_vehicle", "No vehicle"
    VEHICLE_IN_MAINTENANCE = "vehicle_in_maintenance", "Vehicle in maintenance"
    VEHICLE_RETIRED = "vehicle_retired", "Vehicle retired"
    NO_DRIVER = "no_driver", "No driver"
    DRIVER_WRONG_ROLE = "driver_wrong_role", "Not registered as a driver"
    DRIVER_INACTIVE = "driver_inactive", "Driver inactive"
    DRIVER_STAFF_EXITED = "driver_staff_exited", "Driver has left"
    DRIVER_LICENSE_EXPIRED = "driver_license_expired", "Driver's licence expired"
    DRIVER_ON_LEAVE = "driver_on_leave", "Driver on leave"
    # Stands for any of the driver reasons above, for a reader who may not see drivers' records.
    DRIVER_UNAVAILABLE = "driver_unavailable", "Driver unavailable"


class RouteWarning(models.TextChoices):
    """What to put right on a route that can still run. Shown, never refused (ADR-0077)."""

    VEHICLE_INSURANCE_EXPIRED = "vehicle_insurance_expired", "Vehicle insurance expired"
    VEHICLE_FITNESS_EXPIRED = "vehicle_fitness_expired", "Vehicle fitness certificate expired"


def _assert_available(driver: Driver, *, on: datetime.date, field: str) -> None:
    reasons = unavailable_reasons([driver], on=on)[driver.pk]
    if reasons:
        raise DomainRuleViolation({field: UNAVAILABLE[reasons[0]]})


@transaction.atomic
def allocate_route(
    *,
    route: Route,
    changes: dict[str, Vehicle | Driver | None],
    actor_id: uuid.UUID,
    vehicles: models.QuerySet[Vehicle],
    drivers: models.QuerySet[Driver],
    today: datetime.date,
) -> Route:
    """Set the named slots (`vehicle`, `driver`, `attendant`) of a route locked by `lock_route`.

    None clears a slot. Only a slot that changes is checked, so replacing the bus still works
    while the standing driver is on leave. ``vehicles`` and ``drivers`` are what the caller
    reaches. Each row is read again under a lock, so one retired, deactivated or moved out of
    reach meanwhile is refused.
    """
    changed = {
        slot: row
        for slot, row in changes.items()
        if getattr(route, f"{slot}_id") != (row.pk if row else None)
    }

    vehicle = changed.get("vehicle")
    if vehicle is not None:
        current = Vehicle.objects.select_for_update().get(pk=vehicle.pk)
        if not vehicles.filter(pk=current.pk).exists():
            raise DomainRuleViolation({"vehicle_id": MOVED})
        if current.status != VehicleStatus.ACTIVE:
            raise DomainRuleViolation({"vehicle_id": VEHICLE_NOT_ACTIVE})
        riders = route_rider_counts([route.pk], from_date=today)[route.pk]
        if riders > current.capacity:
            raise DomainRuleViolation(
                {"vehicle_id": TOO_FEW_SEATS.format(seats=current.capacity, riders=riders)}
            )

    chosen = {
        slot: row.pk for slot in ("driver", "attendant") if (row := changed.get(slot)) is not None
    }
    people = {
        person.pk: person
        for person in Driver.objects.select_for_update(of=("self",))
        .select_related("staff")
        .filter(pk__in=chosen.values())
        .order_by("pk")
    }
    reached = set(drivers.filter(pk__in=people).values_list("pk", flat=True) if people else ())
    for slot, person_id in chosen.items():
        if person_id not in reached:
            raise DomainRuleViolation({f"{slot}_id": MOVED})
        person = people[person_id]
        if slot == "driver" and person.transport_role != TransportRole.DRIVER:
            raise DomainRuleViolation({"driver_id": NEEDS_DRIVER_ROLE})
        _assert_available(person, on=today, field=f"{slot}_id")

    for slot, row in changed.items():
        setattr(route, slot, row)
    if route.driver_id is not None and route.driver_id == route.attendant_id:
        slot = "attendant_id" if "attendant" in changed else "driver_id"
        raise DomainRuleViolation({slot: SAME_PERSON})
    route.updated_by = actor_id
    route.save(update_fields=[*changed, "updated_by", "updated_at"])
    return route


def uncovered_reasons(
    routes: Collection[Route], *, on: datetime.date
) -> dict[uuid.UUID, list[UncoveredReason]]:
    """Why each active route cannot run on ``on``; empty when it can, or is switched off.

    One query however many routes; load them with `vehicle` and `driver__staff` selected.
    """
    drivers = {route.driver_id: route.driver for route in routes if route.driver is not None}
    away = unavailable_reasons(list(drivers.values()), on=on)
    found: dict[uuid.UUID, list[UncoveredReason]] = {}
    for route in routes:
        reasons = found.setdefault(route.pk, [])
        if route.status != RouteStatus.ACTIVE:
            continue
        if route.vehicle is None:
            reasons.append(UncoveredReason.NO_VEHICLE)
        elif route.vehicle.status != VehicleStatus.ACTIVE:
            reasons.append(UncoveredReason(f"vehicle_{route.vehicle.status}"))
        if route.driver is None:
            reasons.append(UncoveredReason.NO_DRIVER)
        else:
            if route.driver.transport_role != TransportRole.DRIVER:
                reasons.append(UncoveredReason.DRIVER_WRONG_ROLE)
            reasons.extend(UncoveredReason(f"driver_{why}") for why in away[route.driver.pk])
    return found


def route_warnings(
    routes: Collection[Route], *, on: datetime.date
) -> dict[uuid.UUID, list[RouteWarning]]:
    """The expired papers of each active route's vehicle. A paper is good on its expiry day.

    No query; load the routes with `vehicle` selected.
    """
    found: dict[uuid.UUID, list[RouteWarning]] = {}
    for route in routes:
        warnings = found.setdefault(route.pk, [])
        vehicle = route.vehicle
        if (
            route.status != RouteStatus.ACTIVE
            or vehicle is None
            or vehicle.status == VehicleStatus.RETIRED
        ):
            continue
        if vehicle.insurance_expiry is not None and vehicle.insurance_expiry < on:
            warnings.append(RouteWarning.VEHICLE_INSURANCE_EXPIRED)
        if vehicle.fitness_expiry is not None and vehicle.fitness_expiry < on:
            warnings.append(RouteWarning.VEHICLE_FITNESS_EXPIRED)
    return found


def without_driver_reasons(reasons: Collection[UncoveredReason]) -> list[UncoveredReason]:
    """``reasons`` with everything about the driver's own record as one neutral reason.

    Leave, licence and employment status belong to `transport.driver.view`; route crew lack it.
    """
    shown = [why for why in reasons if not why.value.startswith("driver_")]
    if len(shown) < len(reasons):
        shown.append(UncoveredReason.DRIVER_UNAVAILABLE)
    return shown
