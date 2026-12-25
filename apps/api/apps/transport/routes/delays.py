"""A driver or manager reports that a route is running late today (transport.md §12)."""

from __future__ import annotations

import uuid
from functools import partial

from django.db import models, transaction

from apps.transport.assignments.riders import riding_on
from apps.transport.models import Route, RouteStatus, StudentTransportAssignment, TripShift
from apps.transport.tasks import send_delay_notices
from core.api.exceptions import DomainRuleViolation
from core.tenancy.dates import local_date_for

MIN_DELAY_MINUTES = 5
MAX_DELAY_MINUTES = 180
ROUTE_INACTIVE = "An inactive route is not running."
OTHER_SHIFT = "This route does not run in the {shift}."


class DelayReason(models.TextChoices):
    """A fixed list: families read it, so it is never free text."""

    TRAFFIC = "traffic", "Traffic"
    VEHICLE_PROBLEM = "vehicle_problem", "A problem with the vehicle"
    WEATHER = "weather", "Bad weather"
    ROAD_CLOSED = "road_closed", "A closed road"
    LATE_START = "late_start", "A late start"
    OTHER = "other", "Other"


def report_delay(*, route: Route, shift: TripShift, minutes: int, reason: DelayReason) -> int:
    """Tell today's riders from a worker once this commits; returns how many students ride."""
    if route.status != RouteStatus.ACTIVE:
        raise DomainRuleViolation({"non_field": ROUTE_INACTIVE})
    if not route.runs(shift):
        raise DomainRuleViolation({"shift": OTHER_SHIFT.format(shift=shift.label.lower())})
    today = local_date_for(route.tenant_id)
    rides = riding_on(StudentTransportAssignment.objects.filter(route=route), on=today)
    riders = rides.values("student_id").distinct().count()
    if riders:
        send = partial(
            send_delay_notices.delay,
            tenant_id=str(route.tenant_id),
            route_id=str(route.pk),
            report_id=str(uuid.uuid4()),
            on=today.isoformat(),
            shift=shift.value,
            minutes=minutes,
            reason=reason.value,
        )
        transaction.on_commit(send, robust=True)
    return riders
