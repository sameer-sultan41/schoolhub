"""Transport notices to families (module doc §12): in-app and email.

Each is sent after the change commits, so a notice that fails never undoes it.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Sequence
from functools import partial

from django.db import transaction

from apps.transport.assignments.riders import rides_from
from apps.transport.models import AssignmentStatus, Route, StudentTransportAssignment
from apps.transport.recipients import rider_recipients
from apps.transport.tasks import send_ride_confirmations
from core.notifications.catalog import registry as catalog
from core.notifications.models import Notification, NotificationCategory, NotificationChannel
from core.notifications.services import notify
from core.notifications.templates import registry as templates
from core.tenancy.context import tenant_atomic
from core.tenancy.dates import local_date_for

ASSIGNMENT_CONFIRMED = "transport.assignment-confirmed"
ASSIGNMENT_ENDED = "transport.assignment-ended"
ROUTE_CHANGED = "transport.route-changed"
RIDE_SOURCE = "student_transport_assignment"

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
            source_type="route",
            source_id=route.pk,
        )
