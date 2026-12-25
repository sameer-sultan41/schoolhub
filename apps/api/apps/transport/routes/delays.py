"""A driver or manager reports that a route is running late today (transport.md §12)."""

from __future__ import annotations

import uuid
from functools import partial

from django.db import models, transaction

from apps.transport.assignments.riders import riding_on
from apps.transport.models import Route, RouteStatus, StudentTransportAssignment, TripShift
from apps.transport.routes.services import assert_runs
from apps.transport.tasks import send_delay_notices
from core.api.exceptions import DomainRuleViolation
from core.tenancy.dates import local_date_for

MIN_DELAY_MINUTES = 5
MAX_DELAY_MINUTES = 180
ROUTE_INACTIVE = "An inactive route is not running."


class DelayReason(models.TextChoices):
    """A fixed list: families read it, so it is never free text."""

    TRAFFIC = "traffic", "Traffic"
    VEHICLE_PROBLEM = "vehicle_problem", "A problem with the vehicle"
    WEATHER = "weather", "Bad weather"
    ROAD_CLOSED = "road_closed", "A closed road"
    LATE_START = "late_start", "A late start"
    OTHER = "other", "Other"


def report_delay(
    *, route: Route, shift: TripShift, minutes: int, reason: DelayReason, key: str
) -> int:
    """Tell today's riders from a worker once this commits; returns how many students ride.

    Two requests with one ``key`` today are one report, even when both run at once. The school
    calendar is not checked: whoever reports a delay says the bus is running.
    """
    if route.status != RouteStatus.ACTIVE:
        raise DomainRuleViolation({"non_field": ROUTE_INACTIVE})
    assert_runs(route, shift)
    today = local_date_for(route.tenant_id)
    rides = riding_on(StudentTransportAssignment.objects.filter(route=route), on=today)
    riders = rides.values("student_id").distinct().count()
    if riders:
        send = partial(
            send_delay_notices.delay,
            tenant_id=str(route.tenant_id),
            route_id=str(route.pk),
            report_id=str(uuid.uuid5(route.pk, f"{today}:{key}")),
            on=today.isoformat(),
            shift=shift.value,
            minutes=minutes,
            reason=reason.value,
        )
        transaction.on_commit(send, robust=True)
    return riders
