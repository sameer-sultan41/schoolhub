"""Transport notices to families and staff (module doc §12): in-app and email.

One that follows a change is sent after the change commits, so failing never undoes it.
"""

from __future__ import annotations

import datetime
import uuid
from collections import defaultdict
from collections.abc import Sequence
from functools import partial

from django.db import transaction
from django.utils import timezone

from apps.transport.assignments.riders import rides_from, riding_on
from apps.transport.models import (
    AssignmentStatus,
    MaintenanceType,
    Route,
    StudentTransportAssignment,
    TripShift,
    VehicleMaintenance,
)
from apps.transport.recipients import rider_recipients, staff_recipients
from apps.transport.scope import MAINTENANCE_VIEW
from apps.transport.tasks import send_ride_confirmations, send_route_change_notices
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

# A route's changes are told together once nobody has changed it for this long (ADR-0077).
ROUTE_NOTICE_QUIET = datetime.timedelta(minutes=15)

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
_ROUTE_VARS = {"route.name", "riders"}
_EXPIRY_VARS = {"document", "subject", "expiry_date"}
_MAINTENANCE_VARS = {"vehicle", "work", "state"}
_UNCOVERED_VARS = {"route.name", "date", "reasons", "warnings"}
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
    body="The stops or times of {{ route.name }} have changed. {{ riders }}",
    variables=_ROUTE_VARS,
    why="A route's stops, times or shift changed.",
)
_register(
    COMPLIANCE_EXPIRY,
    subject="{{ document }} expiry: {{ subject }}",
    body="{{ document }} of {{ subject }}: the expiry date is {{ expiry_date }}. Please renew it.",
    variables=_EXPIRY_VARS,
    why=(
        "A vehicle's insurance or fitness, or a driver's licence, expires within 30 or 7 days. "
        "A vehicle's is repeated on the day it expires, then weekly until it is renewed."
    ),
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
    body="{{ route.name }} cannot run as allocated on {{ date }}: {{ reasons }}.{{ warnings }}",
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
    """Have the route's families told once it has been left alone for `ROUTE_NOTICE_QUIET`.

    Each change moves the mark and queues its own task; only the last one finds the mark due.
    The mark commits with the change, so the hourly sweep can send what a lost task did not.
    """
    due_at = timezone.now() + ROUTE_NOTICE_QUIET
    Route.objects.filter(pk=route_id).update(families_notice_due_at=due_at)
    send = partial(
        send_route_change_notices.apply_async,
        kwargs={"tenant_id": str(tenant_id), "route_id": str(route_id)},
        eta=due_at,
    )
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


def _ride_text(ride: StudentTransportAssignment, *, route: Route, today: datetime.date) -> str:
    """Where and when one child is picked up and dropped, for the runs the route makes."""
    name = ride.student.first_name
    if ride.start_date > today:
        name = f"{name} (from {ride.start_date.isoformat()})"
    pickup, drop = ride.pickup_stop, ride.drop_stop or ride.pickup_stop
    morning = afternoon = ""
    if route.runs(TripShift.MORNING):
        morning = f"pickup {pickup.name}, {_time(pickup.pickup_time)}"
    if route.runs(TripShift.AFTERNOON):
        afternoon = f"drop {drop.name}, {_time(drop.drop_time)}"
    return f"{name}: {morning or 'no morning run'}; {afternoon or 'no afternoon run'}."


def announce_route_change(route_id: uuid.UUID) -> bool:
    """Tell the families of a route whose quiet period is over; False when there was nothing to do.

    Call it in a transaction with the tenant bound: the claim and the notices commit together.
    A second worker waits on the claim, then finds no mark; a change made meanwhile moved it.
    """
    due = Route.objects.alive().filter(pk=route_id, families_notice_due_at__lte=timezone.now())
    if not due.update(families_notice_due_at=None):
        return False
    route = Route.objects.get(pk=route_id)
    today = local_date_for(route.tenant_id)
    rides = (
        rides_from(today)
        .filter(route=route)
        .exclude(status=AssignmentStatus.PENDING)
        .select_related("student", "pickup_stop", "drop_stop")
        .order_by("start_date", "student__first_name", "pk")
    )
    # Next session's ride from the same stops says nothing the current one does not.
    told: dict[tuple, StudentTransportAssignment] = {}
    for ride in rides:
        drop_id = ride.drop_stop_id or ride.pickup_stop_id
        told.setdefault((ride.student_id, ride.pickup_stop_id, drop_id), ride)
    families = rider_recipients(student_ids={ride.student_id for ride in told.values()})
    lines: defaultdict[Recipient, list[str]] = defaultdict(list)
    for ride in told.values():
        for person in families[ride.student_id]:
            lines[person].append(_ride_text(ride, route=route, today=today))
    # `notify` renders one text per call, so people who read the same one share a call.
    readers: defaultdict[str, list[Recipient]] = defaultdict(list)
    for person, own in lines.items():
        readers[" ".join(own)].append(person)
    for text, recipients in readers.items():
        notify(
            ROUTE_CHANGED,
            tenant_id=route.tenant_id,
            recipients=recipients,
            context={"route.name": route.name, "riders": text},
            source_type=ROUTE_SOURCE,
            source_id=route.pk,
        )
    return bool(readers)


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


def notify_uncovered(
    route: Route,
    *,
    recipients: list[Recipient],
    on: datetime.date,
    reasons: Sequence[str],
    warnings: Sequence[str],
) -> None:
    notify(
        ROUTE_UNCOVERED,
        tenant_id=route.tenant_id,
        recipients=recipients,
        context={
            "route.name": route.name,
            "date": on.isoformat(),
            "reasons": ", ".join(reasons),
            "warnings": f" Also: {', '.join(warnings)}." if warnings else "",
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
        # Before looking, so two workers with one report take turns.
        route = Route.objects.select_for_update(no_key=True).get(pk=route_id)
        sent = Notification.objects.filter(
            event_key=TRIP_ALERT, source_type=DELAY_SOURCE, source_id=report_id
        )
        if sent.exists():
            return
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
