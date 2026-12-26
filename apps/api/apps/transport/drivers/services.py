"""Driver rules (transport.md §5.2, §11)."""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Collection
from enum import StrEnum

from django.db import transaction
from django.http import Http404

from apps.attendance.services import staff_on_leave_between
from apps.staff_management.models import EXITED_EMPLOYMENT_STATUSES, Staff
from apps.transport.models import Driver, DriverStatus, TransportRole
from apps.transport.scope import CampusCheck
from core.api.exceptions import Conflict, DomainRuleViolation

ALREADY_REGISTERED = "This staff member already has a transport record."
STAFF_EXITED = "This staff member has left the school."
LICENCE_REQUIRED = "A driver needs a licence number and an expiry date."
LICENCE_EXPIRED = "An active driver's licence must expire after today."


class Unavailable(StrEnum):
    """Why someone cannot run a route on a date."""

    INACTIVE = "inactive"
    STAFF_EXITED = "staff_exited"
    LICENSE_EXPIRED = "license_expired"
    ON_LEAVE = "on_leave"


def _has_left(staff: Staff) -> bool:
    # Deleting a staff record leaves its employment status as it was.
    return staff.deleted_at is not None or staff.employment_status in EXITED_EMPLOYMENT_STATUSES


def _licence_expired(driver: Driver, *, on: datetime.date) -> bool:
    return (
        driver.transport_role == TransportRole.DRIVER
        and driver.license_expiry is not None
        and driver.license_expiry < on
    )


def still_drives(driver: Driver, *, on: datetime.date) -> bool:
    """An active, licensed driver who has not left. Leave is not looked at: it is private."""
    return (
        driver.status == DriverStatus.ACTIVE
        and driver.transport_role == TransportRole.DRIVER
        and not _has_left(driver.staff)
        and not _licence_expired(driver, on=on)
    )


def _assert_rules(driver: Driver, *, today: datetime.date, activating: bool) -> None:
    """``activating``: this write makes the record active, or changes an active one's licence."""
    if driver.transport_role == TransportRole.DRIVER:
        missing = [
            field for field in ("license_no", "license_expiry") if not getattr(driver, field)
        ]
        if missing:
            raise DomainRuleViolation(dict.fromkeys(missing, LICENCE_REQUIRED))
    if not activating:
        return
    if _has_left(driver.staff):
        raise DomainRuleViolation({"staff_id": STAFF_EXITED})
    if (
        driver.transport_role == TransportRole.DRIVER
        and driver.license_expiry is not None
        and driver.license_expiry <= today
    ):
        raise DomainRuleViolation({"license_expiry": LICENCE_EXPIRED})


def create_driver(
    *, data: dict, tenant_id: uuid.UUID, actor_id: uuid.UUID, today: datetime.date
) -> Driver:
    driver = Driver(**data, tenant_id=tenant_id, created_by=actor_id, updated_by=actor_id)
    if _has_left(driver.staff):
        raise DomainRuleViolation({"staff_id": STAFF_EXITED})
    _assert_rules(driver, today=today, activating=driver.status == DriverStatus.ACTIVE)
    # A readable 409; the unique constraint decides a race.
    if Driver.objects.alive().filter(staff_id=driver.staff_id).exists():
        raise Conflict(ALREADY_REGISTERED)
    driver.save()
    return driver


def lock_driver(driver: Driver, assert_reach: CampusCheck) -> Driver:
    """The live row under a lock, checked on the campus its staff record is on now.

    A caller that records what a write changed reads `before` from this row.
    """
    locked = (
        Driver.objects.select_for_update(of=("self",))
        .alive()
        .select_related("staff")
        .filter(pk=driver.pk)
        .first()
    )
    if locked is None:
        raise Http404("No such driver.")
    assert_reach(locked.staff.campus_id)
    return locked


@transaction.atomic
def update_driver(
    *,
    driver: Driver,
    data: dict,
    actor_id: uuid.UUID,
    today: datetime.date,
    assert_reach: CampusCheck,
) -> Driver:
    locked = lock_driver(driver, assert_reach)
    changed = {field: value for field, value in data.items() if getattr(locked, field) != value}
    if "license_expiry" in changed:
        # A new date needs its own reminders.
        changed["license_alert_stage"] = None
    for field, value in changed.items():
        setattr(locked, field, value)
    # An unrelated edit still saves after a licence lapses, so the record can be corrected.
    activating = locked.status == DriverStatus.ACTIVE and bool(
        changed.keys() & {"status", "transport_role", "license_expiry"}
    )
    _assert_rules(locked, today=today, activating=activating)
    locked.updated_by = actor_id
    locked.save(update_fields=[*changed, "updated_by", "updated_at"])
    return locked


def unavailable_reasons(
    drivers: Collection[Driver], *, on: datetime.date
) -> dict[uuid.UUID, list[Unavailable]]:
    """Why each of ``drivers`` cannot run a route on ``on``; an empty list means available.

    One query however many drivers; load them with `select_related("staff")`.
    """
    away = staff_on_leave_between(
        staff_ids=[driver.staff_id for driver in drivers], start_date=on, end_date=on
    )
    reasons: dict[uuid.UUID, list[Unavailable]] = {}
    for driver in drivers:
        found = reasons.setdefault(driver.pk, [])
        if driver.status != DriverStatus.ACTIVE:
            found.append(Unavailable.INACTIVE)
        if _has_left(driver.staff):
            found.append(Unavailable.STAFF_EXITED)
        if _licence_expired(driver, on=on):
            found.append(Unavailable.LICENSE_EXPIRED)
        if driver.staff_id in away:
            found.append(Unavailable.ON_LEAVE)
    return reasons
