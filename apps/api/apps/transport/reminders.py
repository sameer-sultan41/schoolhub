"""The nightly transport notices to staff (transport.md §12).

Each notice is claimed and sent in its own savepoint, so one that fails is logged, stays due and
never stops the rest. The caller binds the tenant.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from functools import cache, partial

from django.db import transaction
from django.db.models import Q, QuerySet

from apps.school_organization.calendar import working_day_map
from apps.staff_management.models import EXITED_EMPLOYMENT_STATUSES
from apps.transport.assignments.riders import riding_on
from apps.transport.features import TRANSPORT_FEATURE
from apps.transport.models import (
    Driver,
    DriverStatus,
    MaintenanceStatus,
    Route,
    RouteStatus,
    StudentTransportAssignment,
    TransportRole,
    Vehicle,
    VehicleMaintenance,
    VehicleStatus,
)
from apps.transport.notifications import (
    ROUTE_SOURCE,
    ROUTE_UNCOVERED,
    notify_expiry,
    notify_maintenance,
    notify_uncovered,
)
from apps.transport.recipients import staff_recipients
from apps.transport.routes.allocation import uncovered_reasons
from apps.transport.scope import (
    DRIVER_VIEW,
    MAINTENANCE_VIEW,
    ROUTE_UPDATE,
    ROUTE_VIEW,
    VEHICLE_VIEW,
)
from core.notifications.models import Notification
from core.notifications.services import Recipient
from core.tenancy.dates import local_date_for, zone_for
from core.tenancy.features import is_feature_enabled

logger = logging.getLogger(__name__)

# Days before expiry a reminder goes out, nearest first.
EXPIRY_STAGES = (7, 30)

# Recipients by campus, read once per sweep.
type ToldOn = Callable[[uuid.UUID | None], list[Recipient]]


@dataclass(frozen=True)
class _Paper:
    """A dated document, and the column that records the reminder already sent for its date."""

    label: str
    date_field: str
    stage_field: str


INSURANCE = _Paper("Insurance", "insurance_expiry", "insurance_alert_stage")
FITNESS = _Paper("Fitness certificate", "fitness_expiry", "fitness_alert_stage")
LICENCE = _Paper("Driving licence", "license_expiry", "license_alert_stage")


def due_stage(expiry: datetime.date, sent: int | None, *, today: datetime.date) -> int | None:
    """The reminder due now, or None. A T-30 a missed night skipped is still sent until T-7."""
    days_left = (expiry - today).days
    for stage in EXPIRY_STAGES:
        if days_left <= stage:
            return stage if sent is None or sent > stage else None
    return None


def _told_on(*keys: str) -> ToldOn:
    @cache
    def told(campus_id: uuid.UUID | None) -> list[Recipient]:
        return staff_recipients(*keys, campus_id=campus_id)

    return told


def _attempt(send: Callable[[], bool], row: Vehicle | Driver | Route | VehicleMaintenance) -> int:
    try:
        with transaction.atomic():
            return int(send())
    except Exception:
        logger.exception(
            "the transport notice failed for %s %s in tenant %s",
            type(row).__name__,
            row.pk,
            row.tenant_id,
        )
        return 0


def _remind_paper(
    row: Vehicle | Driver,
    paper: _Paper,
    *,
    subject: str,
    recipients: list[Recipient],
    today: datetime.date,
) -> bool:
    expiry, sent = getattr(row, paper.date_field), getattr(row, paper.stage_field)
    stage = due_stage(expiry, sent, today=today)
    if stage is None or not recipients:
        return False
    # Claims the stage only for the date and stage read, so a renewal made meanwhile keeps its own.
    claimed = (
        type(row)
        .objects.filter(pk=row.pk, **{paper.date_field: expiry, paper.stage_field: sent})
        .update(**{paper.stage_field: stage})
    )
    if not claimed:
        return False
    notify_expiry(
        tenant_id=row.tenant_id,
        recipients=recipients,
        document=paper.label,
        subject=subject,
        expiry=expiry,
        source_type=type(row).__name__.lower(),
        source_id=row.pk,
    )
    return True


def _expiring(paper: _Paper, *, today: datetime.date) -> Q:
    horizon = today + datetime.timedelta(days=max(EXPIRY_STAGES))
    return Q(**{f"{paper.date_field}__lte": horizon}) & (
        Q(**{f"{paper.stage_field}__isnull": True})
        | Q(**{f"{paper.stage_field}__gt": min(EXPIRY_STAGES)})
    )


def _vehicle_papers(today: datetime.date) -> int:
    told = _told_on(VEHICLE_VIEW)
    fleet = Vehicle.objects.alive().exclude(status=VehicleStatus.RETIRED)
    count = 0
    for paper in (INSURANCE, FITNESS):
        for vehicle in fleet.filter(_expiring(paper, today=today)).order_by("registration_no"):
            send = partial(
                _remind_paper,
                vehicle,
                paper,
                subject=vehicle.registration_no,
                recipients=told(vehicle.campus_id),
                today=today,
            )
            count += _attempt(send, vehicle)
    return count


def _licences(today: datetime.date) -> int:
    told = _told_on(DRIVER_VIEW)
    drivers = (
        Driver.objects.alive()
        .filter(
            _expiring(LICENCE, today=today),
            transport_role=TransportRole.DRIVER,
            status=DriverStatus.ACTIVE,
            staff__deleted_at__isnull=True,
        )
        .exclude(staff__employment_status__in=EXITED_EMPLOYMENT_STATUSES)
        .select_related("staff")
        .order_by("created_at", "pk")
    )
    return sum(
        _attempt(
            partial(
                _remind_paper,
                driver,
                LICENCE,
                subject=f"{driver.staff.first_name} {driver.staff.last_name}".strip(),
                recipients=told(driver.staff.campus_id),
                today=today,
            ),
            driver,
        )
        for driver in drivers
    )


def _due_jobs(today: datetime.date) -> QuerySet[VehicleMaintenance]:
    """Untold due dates, each from the latest completed job of its vehicle and type."""
    latest = (
        VehicleMaintenance.objects.alive()
        .filter(status=MaintenanceStatus.COMPLETED, vehicle__deleted_at__isnull=True)
        .exclude(vehicle__status=VehicleStatus.RETIRED)
        .order_by("vehicle_id", "maintenance_type", "-performed_on", "-created_at")
        .distinct("vehicle_id", "maintenance_type")
    )
    return (
        VehicleMaintenance.objects.filter(
            pk__in=latest.values("pk"), next_due_on__lte=today, due_notified_for__isnull=True
        )
        .select_related("vehicle")
        .order_by("next_due_on", "pk")
    )


def _remind_due(job: VehicleMaintenance, *, recipients: list[Recipient]) -> bool:
    if not recipients or job.next_due_on is None:
        return False
    unclaimed = VehicleMaintenance.objects.filter(pk=job.pk, due_notified_for__isnull=True)
    if not unclaimed.update(due_notified_for=job.next_due_on):
        return False
    state = f"due on {job.next_due_on.isoformat()}"
    notify_maintenance(job, recipients=recipients, state=state)
    return True


def _maintenance(today: datetime.date) -> int:
    told = _told_on(MAINTENANCE_VIEW)
    return sum(
        _attempt(partial(_remind_due, job, recipients=told(job.vehicle.campus_id)), job)
        for job in _due_jobs(today)
    )


def _remind_uncovered(
    route: Route, *, on: datetime.date, reasons: list[str], recipients: list[Recipient]
) -> bool:
    if not recipients:
        return False
    notify_uncovered(route, recipients=recipients, on=on, reasons=reasons)
    return True


def _running(routes: list[Route], on: datetime.date) -> list[Route]:
    """Those whose campus is open. One with no campus stops only when the whole school does."""
    calendar = working_day_map((on, route.campus_id) for route in routes)
    return [route for route in routes if calendar[on, route.campus_id][0]]


def _uncovered_routes(tenant_id: uuid.UUID, today: datetime.date) -> int:
    """Only routes someone rides today: a route still being set up needs no cover."""
    told = _told_on(ROUTE_VIEW, ROUTE_UPDATE)
    ridden = riding_on(StudentTransportAssignment.objects.all(), on=today).values("route_id")
    day_start = datetime.datetime.combine(today, datetime.time.min, tzinfo=zone_for(tenant_id))
    told_today = Notification.objects.filter(
        event_key=ROUTE_UNCOVERED, source_type=ROUTE_SOURCE, created_at__gte=day_start
    )
    routes = list(
        Route.objects.alive()
        .filter(status=RouteStatus.ACTIVE, pk__in=ridden)
        .exclude(pk__in=told_today.values("source_id"))
        .select_related("vehicle", "driver__staff")
        .order_by("name", "pk")
    )
    routes = _running(routes, today)
    uncovered = uncovered_reasons(routes, on=today)
    return sum(
        _attempt(
            partial(
                _remind_uncovered,
                route,
                on=today,
                reasons=[str(reason.label).lower() for reason in uncovered[route.pk]],
                recipients=told(route.campus_id),
            ),
            route,
        )
        for route in routes
        if uncovered[route.pk]
    )


def send_daily_notices(tenant_id: uuid.UUID, *, today: datetime.date | None = None) -> int:
    """One school's due notices; returns how many were sent."""
    if not is_feature_enabled(TRANSPORT_FEATURE, tenant_id=tenant_id):
        return 0
    today = today or local_date_for(tenant_id)
    return (
        _uncovered_routes(tenant_id, today)
        + _vehicle_papers(today)
        + _licences(today)
        + _maintenance(today)
    )
