"""Who and what runs a route: `:allocate`, and whether a route is covered on a day (§5.5)."""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Collection

from django.db import models, transaction

from apps.transport.drivers.services import Unavailable, unavailable_reasons
from apps.transport.models import (
    Driver,
    Route,
    RouteStatus,
    TransportRole,
    Vehicle,
    VehicleStatus,
)
from apps.transport.route_stops.services import lock_route
from core.api.exceptions import DomainRuleViolation

VEHICLE_NOT_ACTIVE = "Only an active vehicle can run a route."
NEEDS_DRIVER_ROLE = "Only someone registered as a driver can drive a route."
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
    DRIVER_INACTIVE = "driver_inactive", "Driver inactive"
    DRIVER_STAFF_EXITED = "driver_staff_exited", "Driver has left"
    DRIVER_LICENSE_EXPIRED = "driver_license_expired", "Driver's licence expired"
    DRIVER_ON_LEAVE = "driver_on_leave", "Driver on leave"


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
    today: datetime.date,
) -> Route:
    """Set the named slots (`vehicle`, `driver`, `attendant`); None clears one.

    Only a slot that changes is checked, so replacing the bus still works while the standing
    driver is on leave. The caller resolved each row within its own reach.
    """
    locked = lock_route(route.pk)
    changed = {
        slot: row
        for slot, row in changes.items()
        if getattr(locked, f"{slot}_id") != (row.pk if row else None)
    }

    vehicle = changed.get("vehicle")
    if vehicle is not None:
        # Locked, so it cannot be retired while it is being allocated.
        current = Vehicle.objects.select_for_update().get(pk=vehicle.pk)
        if current.status != VehicleStatus.ACTIVE:
            raise DomainRuleViolation({"vehicle_id": VEHICLE_NOT_ACTIVE})

    for slot in ("driver", "attendant"):
        person = changed.get(slot)
        if not isinstance(person, Driver):
            continue
        if slot == "driver" and person.transport_role != TransportRole.DRIVER:
            raise DomainRuleViolation({"driver_id": NEEDS_DRIVER_ROLE})
        _assert_available(person, on=today, field=f"{slot}_id")

    for slot, row in changed.items():
        setattr(locked, slot, row)
    if locked.driver_id is not None and locked.driver_id == locked.attendant_id:
        slot = "attendant_id" if "attendant" in changed else "driver_id"
        raise DomainRuleViolation({slot: SAME_PERSON})
    locked.updated_by = actor_id
    locked.save(update_fields=[*changed, "updated_by", "updated_at"])
    return locked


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
            reasons.extend(UncoveredReason(f"driver_{why}") for why in away[route.driver.pk])
    return found
