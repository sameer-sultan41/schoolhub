"""Transport notices to families and staff (module doc §12): in-app and email.

One that follows a change is sent after the change commits, so failing never undoes it.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Sequence
from functools import partial

from django.db import transaction

from apps.transport.assignments.riders import rides_from, riding_on
from apps.transport.models import (
    AssignmentStatus,
    MaintenanceType,
    Route,
    StudentTransportAssignment,
    VehicleMaintenance,
)
from apps.transport.recipients import rider_recipients, staff_recipients
from apps.transport.scope import MAINTENANCE_VIEW
from apps.transport.tasks import send_ride_confirmations
from core.notifications.catalog import registry as catalog
from core.notifications.models import Notification, NotificationCategory, NotificationChannel
from core.notifications.services import Recipient, notify
from core.notifications.templates import registry as templates
from core.tenancy.context import tenant_atomic
from core.tenancy.dates import local_date_for

ASSIGNMENT_CONFIRMED = "transport.assignment-confirmed"
ASSIGNMENT_ENDED = "transport.assignment-ended"
ROUTE_CHANGED = "transport.route-changed"
COMPLIANCE_EXPIRY = "transport.compliance-expiry"
MAINTENANCE_DUE = "transport.vehicle-maintenance-due"
ROUTE_UNCOVERED = "transport.route-uncovered"
TRIP_ALERT = "transport.trip-alert"
RIDE_SOURCE = "student_transport_assignment"
MAINTENANCE_SOURCE = "vehicle_maintenance"
ROUTE_SOURCE = "route"
DELAY_SOURCE = "route_delay"

NO_TIME = "not set yet"

_CONFIRMED_VARS = {
    "student.first_name",
    "route.name",
    "start_date",
    "pickup.stop",
    "pickup.time",
    "drop.stop",
    "drop.time",
}
_ENDED_VARS = {"student.first_name", "route.name", "end_date"}
_ROUTE_VARS = {"route.name"}
_EXPIRY_VARS = {"document", "subject", "expiry_date"}
_MAINTENANCE_VARS = {"vehicle", "work", "state"}
_UNCOVERED_VARS = {"route.name", "date", "reasons"}
_DELAY_VARS = {"route.name", "shift", "minutes", "reason"}


def _register(event_key: str, *, subject: str, body: str, variables: set[str], why: str) -> None:
    catalog.register(
        event_key,
        template_code=event_key,
        category=NotificationCategory.TRANSPORT,
        channels={NotificationChannel.EMAIL},
        variables=variables,
        description=why,
    )
    for channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
        templates.register(
            event_key, channel=channel, subject=subject, body=body, variables=variables
        )


_register(
    ASSIGNMENT_CONFIRMED,
    subject="School transport confirmed for {{ student.first_name }}",
    body=(
        "{{ student.first_name }} has a seat on {{ route.name }} from {{ start_date }}. "
        "Pickup: {{ pickup.stop }}, {{ pickup.time }}. Drop: {{ drop.stop }}, {{ drop.time }}."
    ),
    variables=_CONFIRMED_VARS,
    why="A student was given a seat on a route.",
)
_register(
    ASSIGNMENT_ENDED,
    subject="School transport ending for {{ student.first_name }}",
    body="{{ student.first_name }}'s last day on {{ route.name }} is {{ end_date }}.",
    variables=_ENDED_VARS,
    why="A student's ride on a route was ended.",
)
_register(
    ROUTE_CHANGED,
    subject="Changes to {{ route.name }}",
    body=(
        "The stops or times of {{ route.name }} have changed. "
        "Please check the new pickup and drop times in the portal."
    ),
    variables=_ROUTE_VARS,
    why="A route's stops, times or shift changed.",
)
_register(
    COMPLIANCE_EXPIRY,
    subject="{{ document }} expiry: {{ subject }}",
    body="{{ document }} of {{ subject }}: the expiry date is {{ expiry_date }}. Please renew it.",
    variables=_EXPIRY_VARS,
    why="A vehicle's insurance or fitness, or a driver's licence, expires within 30 or 7 days.",
)
_register(
    MAINTENANCE_DUE,
    subject="Maintenance: {{ vehicle }}",
    body="{{ vehicle }} ({{ work }}): {{ state }}.",
    variables=_MAINTENANCE_VARS,
    why="A vehicle's next service is due, or it went off the road for work.",
)
_register(
    ROUTE_UNCOVERED,
    subject="{{ route.name }} is not covered on {{ date }}",
    body="{{ route.name }} cannot run as allocated on {{ date }}: {{ reasons }}.",
    variables=_UNCOVERED_VARS,
    why="A route with riders has no vehicle or driver able to run it today.",
)
_register(
    TRIP_ALERT,
    subject="{{ route.name }} is running late",
    body=(
        "The {{ shift }} run of {{ route.name }} is about {{ minutes }} minutes late today. "
        "Reason: {{ reason }}."
    ),
    variables=_DELAY_VARS,
    why="A route's driver or manager reported a delay.",
)


def assignments_confirmed(*, tenant_id: uuid.UUID, assignment_ids: Sequence[uuid.UUID]) -> None:
    """Tell each family once the change commits, from a worker: a bulk run is 100 notices."""
    if assignment_ids:
        send = partial(
            send_ride_confirmations.delay,
            tenant_id=str(tenant_id),
            assignment_ids=[str(pk) for pk in assignment_ids],
        )
        transaction.on_commit(send, robust=True)


def assignment_ended(*, tenant_id: uuid.UUID, assignment_id: uuid.UUID) -> None:
    send = partial(_notify_ended, tenant_id=tenant_id, assignment_id=assignment_id)
    transaction.on_commit(send, robust=True)


def route_changed(*, tenant_id: uuid.UUID, route_id: uuid.UUID) -> None:
    send = partial(_notify_route_changed, tenant_id=tenant_id, route_id=route_id)
    transaction.on_commit(send, robust=True)


def vehicle_down(*, tenant_id: uuid.UUID, job_id: uuid.UUID, actor_id: uuid.UUID) -> None:
    send = partial(_notify_vehicle_down, tenant_id=tenant_id, job_id=job_id, actor_id=actor_id)
    transaction.on_commit(send, robust=True)


def _time(at: datetime.time | None) -> str:
    return at.strftime("%H:%M") if at else NO_TIME


def notify_confirmed(*, tenant_id: uuid.UUID, assignment_ids: Sequence[uuid.UUID]) -> None:
    """One notice per active ride. A ride already announced is skipped, so a retry is safe."""
    with tenant_atomic(tenant_id):
        announced = Notification.objects.filter(
            event_key=ASSIGNMENT_CONFIRMED, source_type=RIDE_SOURCE, source_id__in=assignment_ids
        ).values("source_id")
        rides = list(
            StudentTransportAssignment.objects.alive()
            .filter(pk__in=assignment_ids, status=AssignmentStatus.ACTIVE)
            .exclude(pk__in=announced)
            .select_related("student", "route", "pickup_stop", "drop_stop")
        )
        recipients = rider_recipients(student_ids=[ride.student_id for ride in rides])
        for ride in rides:
            drop = ride.drop_stop or ride.pickup_stop
            notify(
                ASSIGNMENT_CONFIRMED,
                tenant_id=tenant_id,
                recipients=recipients[ride.student_id],
                context={
                    "student.first_name": ride.student.first_name,
                    "route.name": ride.route.name,
                    "start_date": ride.start_date.isoformat(),
                    "pickup.stop": ride.pickup_stop.name,
                    "pickup.time": _time(ride.pickup_stop.pickup_time),
                    "drop.stop": drop.name,
                    "drop.time": _time(drop.drop_time),
                },
                source_type=RIDE_SOURCE,
                source_id=ride.pk,
            )


def _notify_ended(*, tenant_id: uuid.UUID, assignment_id: uuid.UUID) -> None:
    with tenant_atomic(tenant_id):
        ride = StudentTransportAssignment.objects.select_related("student", "route").get(
            pk=assignment_id
        )
        if ride.end_date is None:
            return
        notify(
            ASSIGNMENT_ENDED,
            tenant_id=tenant_id,
            recipients=rider_recipients(student_ids=[ride.student_id])[ride.student_id],
            context={
                "student.first_name": ride.student.first_name,
                "route.name": ride.route.name,
                "end_date": ride.end_date.isoformat(),
            },
            source_type=RIDE_SOURCE,
            source_id=ride.pk,
        )


def _notify_route_changed(*, tenant_id: uuid.UUID, route_id: uuid.UUID) -> None:
    """One notice per person, however many of their children ride the route or soon will."""
    with tenant_atomic(tenant_id):
        route = Route.objects.get(pk=route_id)
        rides = rides_from(local_date_for(tenant_id)).exclude(status=AssignmentStatus.PENDING)
        riders = rides.filter(route=route).values_list("student_id", flat=True)
        families = rider_recipients(student_ids=set(riders)).values()
        recipients = list(dict.fromkeys(person for family in families for person in family))
        if not recipients:
            return
        notify(
            ROUTE_CHANGED,
            tenant_id=tenant_id,
            recipients=recipients,
            context={"route.name": route.name},
            source_type=ROUTE_SOURCE,
            source_id=route.pk,
        )


def notify_expiry(
    *,
    tenant_id: uuid.UUID,
    recipients: list[Recipient],
    document: str,
    subject: str,
    expiry: datetime.date,
    source_type: str,
    source_id: uuid.UUID,
) -> None:
    notify(
        COMPLIANCE_EXPIRY,
        tenant_id=tenant_id,
        recipients=recipients,
        context={"document": document, "subject": subject, "expiry_date": expiry.isoformat()},
        source_type=source_type,
        source_id=source_id,
    )


def notify_maintenance(job: VehicleMaintenance, *, recipients: list[Recipient], state: str) -> None:
    notify(
        MAINTENANCE_DUE,
        tenant_id=job.tenant_id,
        recipients=recipients,
        context={
            "vehicle": job.vehicle.registration_no,
            "work": MaintenanceType(job.maintenance_type).label,
            "state": state,
        },
        source_type=MAINTENANCE_SOURCE,
        source_id=job.pk,
    )


def _notify_vehicle_down(*, tenant_id: uuid.UUID, job_id: uuid.UUID, actor_id: uuid.UUID) -> None:
    """Whoever started the work already knows."""
    with tenant_atomic(tenant_id):
        job = VehicleMaintenance.objects.select_related("vehicle").get(pk=job_id)
        recipients = staff_recipients(
            MAINTENANCE_VIEW, campus_id=job.vehicle.campus_id, exclude=actor_id
        )
        if recipients and job.down_from is not None:
            state = f"off the road from {job.down_from.isoformat()}"
            notify_maintenance(job, recipients=recipients, state=state)


def already_told(event_key: str, source_type: str, source_id: uuid.UUID, **filters: object) -> bool:
    return Notification.objects.filter(
        event_key=event_key, source_type=source_type, source_id=source_id, **filters
    ).exists()


def notify_uncovered(
    route: Route, *, recipients: list[Recipient], on: datetime.date, reasons: Sequence[str]
) -> None:
    notify(
        ROUTE_UNCOVERED,
        tenant_id=route.tenant_id,
        recipients=recipients,
        context={
            "route.name": route.name,
            "date": on.isoformat(),
            "reasons": ", ".join(reasons),
        },
        source_type=ROUTE_SOURCE,
        source_id=route.pk,
    )


def notify_delay(
    *,
    tenant_id: uuid.UUID,
    route_id: uuid.UUID,
    report_id: uuid.UUID,
    on: datetime.date,
    shift: str,
    minutes: int,
    reason: str,
) -> None:
    """Tell everyone riding on ``on`` once; a report already sent is skipped, so a retry is safe."""
    with tenant_atomic(tenant_id):
        if already_told(TRIP_ALERT, DELAY_SOURCE, report_id):
            return
        route = Route.objects.get(pk=route_id)
        riders = riding_on(StudentTransportAssignment.objects.filter(route=route), on=on)
        families = rider_recipients(
            student_ids=set(riders.values_list("student_id", flat=True))
        ).values()
        recipients = list(dict.fromkeys(person for family in families for person in family))
        if not recipients:
            return
        notify(
            TRIP_ALERT,
            tenant_id=tenant_id,
            recipients=recipients,
            context={
                "route.name": route.name,
                "shift": shift,
                "minutes": minutes,
                "reason": reason,
            },
            source_type=DELAY_SOURCE,
            source_id=report_id,
        )
