"""The hourly transport sweep: staff notices, and route changes left untold (transport.md §12).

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
from django.utils import timezone

from apps.school_organization.calendar import working_day_map
from apps.staff_management.models import EXITED_EMPLOYMENT_STATUSES
from apps.transport.assignments.riders import riding_on
from apps.transport.features import TRANSPORT_FEATURE
from apps.transport.maintenance.due import jobs_due
from apps.transport.models import (
    Driver,
    DriverStatus,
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
    announce_route_change,
    notify_expiry,
    notify_maintenance,
    notify_uncovered,
)
from apps.transport.recipients import staff_recipients
from apps.transport.routes.allocation import route_warnings, uncovered_reasons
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
from core.tenancy.locks import AdvisoryLockNamespace, advisory_xact_lock

logger = logging.getLogger(__name__)

# The school's own hours the staff notices go out in, 05:00 to 17:59. The first pass comes before
# a morning run; the later ones send what it missed or could not know yet.
NOTICE_HOURS = range(5, 18)

# Days before expiry a reminder goes out, nearest first.
EXPIRY_STAGES = (7, 30)
# Days between the reminders of a vehicle's paper that has run out.
EXPIRED_EVERY = 7

# Recipients by campus, read once per sweep.
type ToldOn = Callable[[uuid.UUID | None], list[Recipient]]


@dataclass(frozen=True)
class _Paper:
    """A dated document, and the column that records the reminder already sent for its date."""

    label: str
    date_field: str
    stage_field: str
    # Told again on the day it expires, then every `EXPIRED_EVERY` days. A driver's licence is
    # not: once expired, it stops the route, and that is told every day.
    repeats: bool = False


INSURANCE = _Paper("Insurance", "insurance_expiry", "insurance_alert_stage", repeats=True)
FITNESS = _Paper("Fitness certificate", "fitness_expiry", "fitness_alert_stage", repeats=True)
LICENCE = _Paper("Driving licence", "license_expiry", "license_alert_stage")


def due_stage(
    expiry: datetime.date, sent: int | None, *, today: datetime.date, repeats: bool
) -> int | None:
    """The reminder due now, or None. A T-30 a missed night skipped is still sent until T-7.

    With ``repeats``, the stages go on as 0, -7, -14 and so on, one for each week expired.
    """
    days_left = (expiry - today).days
    stages: tuple[int, ...] = EXPIRY_STAGES
    if repeats and days_left <= 0:
        stages = (days_left + (-days_left % EXPIRED_EVERY),)
    for stage in stages:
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
    stage = due_stage(expiry, sent, today=today, repeats=paper.repeats)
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
    """A superset of what is due: `due_stage` decides on each row."""
    horizon = today + datetime.timedelta(days=max(EXPIRY_STAGES))
    open_stage = Q(**{f"{paper.stage_field}__isnull": True}) | Q(
        **{f"{paper.stage_field}__gt": min(EXPIRY_STAGES)}
    )
    if paper.repeats:
        open_stage |= Q(**{f"{paper.date_field}__lte": today})
    return Q(**{f"{paper.date_field}__lte": horizon}) & open_stage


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


def _untold_due_jobs(today: datetime.date) -> QuerySet[VehicleMaintenance]:
    return (
        jobs_due(by=today)
        .filter(due_notified_for__isnull=True)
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
        for job in _untold_due_jobs(today)
    )


def _remind_uncovered(
    route: Route,
    *,
    on: datetime.date,
    reasons: list[str],
    warnings: list[str],
    recipients: list[Recipient],
) -> bool:
    if not recipients:
        return False
    notify_uncovered(route, recipients=recipients, on=on, reasons=reasons, warnings=warnings)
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
    warnings = route_warnings(routes, on=today)
    return sum(
        _attempt(
            partial(
                _remind_uncovered,
                route,
                on=today,
                reasons=[str(reason.label).lower() for reason in uncovered[route.pk]],
                warnings=[str(warning.label).lower() for warning in warnings[route.pk]],
                recipients=told(route.campus_id),
            ),
            route,
        )
        for route in routes
        if uncovered[route.pk]
    )


def _untold_route_changes() -> int:
    """Changes whose own task was lost with the broker or a worker (ADR-0077)."""
    # By id, and before any vehicle: the lock order of every other write.
    routes = Route.objects.alive().filter(families_notice_due_at__lte=timezone.now()).order_by("pk")
    return sum(_attempt(partial(announce_route_change, route.pk), route) for route in routes)


def send_daily_notices(tenant_id: uuid.UUID, *, today: datetime.date | None = None) -> int:
    """One school's staff notices that are due and untold; returns how many were sent."""
    # Two passes can overlap, and "already told today" is only read, so the second one waits.
    advisory_xact_lock(AdvisoryLockNamespace.TRANSPORT_NOTICES, tenant_id)
    today = today or local_date_for(tenant_id)
    return (
        _uncovered_routes(tenant_id, today)
        + _vehicle_papers(today)
        + _licences(today)
        + _maintenance(today)
    )


def send_due_notices(tenant_id: uuid.UUID) -> int:
    """The step of the hourly task. What was sent is claimed, so a later pass does not repeat it."""
    if not is_feature_enabled(TRANSPORT_FEATURE, tenant_id=tenant_id):
        return 0
    sent = _untold_route_changes()
    if timezone.now().astimezone(zone_for(tenant_id)).hour in NOTICE_HOURS:
        sent += send_daily_notices(tenant_id)
    return sent
