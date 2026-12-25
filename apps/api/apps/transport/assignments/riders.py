"""Who rides, on which day, and how many seats that takes. Reads only."""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Collection
from itertools import accumulate
from typing import TYPE_CHECKING

from django.db.models import Q
from django.db.models.functions import Least

from apps.transport.models import AssignmentStatus, StudentTransportAssignment

if TYPE_CHECKING:
    from django.db.models import QuerySet

DAY = datetime.timedelta(days=1)


def riding_on(
    queryset: QuerySet[StudentTransportAssignment], *, on: datetime.date
) -> QuerySet[StudentTransportAssignment]:
    """The rides under way on a day, by their dates: one ended for a later day still counts."""
    return queryset.filter(
        Q(end_date__isnull=True) | Q(end_date__gte=on),
        deleted_at__isnull=True,
        start_date__lte=on,
        academic_session__end_date__gte=on,
    ).exclude(status__in=[AssignmentStatus.PENDING, AssignmentStatus.REJECTED])


def seat_rides() -> QuerySet[StudentTransportAssignment]:
    """Every ride that takes a seat, requests included, with the `last_day` it does."""
    return (
        StudentTransportAssignment.objects.alive()
        .exclude(status=AssignmentStatus.REJECTED)
        # PostgreSQL's LEAST skips a null end date.
        .annotate(last_day=Least("end_date", "academic_session__end_date"))
    )


def _most_at_once(spans: Collection[tuple[datetime.date, datetime.date]]) -> int:
    changes = [(first, 1) for first, _ in spans]
    # The day after the last one frees the seat; -1 sorts before +1 on the same day.
    changes += [(last + DAY, -1) for _, last in spans]
    return max(accumulate(change for _, change in sorted(changes)), default=0)


def route_rider_counts(
    route_ids: Collection[uuid.UUID],
    *,
    from_date: datetime.date,
    to_date: datetime.date | None = None,
) -> dict[uuid.UUID, int]:
    """Per route, the most seats taken on any one day from ``from_date`` (to ``to_date``).

    The busiest day, not the number of rides: this session's riders and those already
    assigned for the next one never share the bus. One query.
    """
    rides = seat_rides().filter(route_id__in=route_ids, last_day__gte=from_date)
    if to_date is not None:
        rides = rides.filter(start_date__lte=to_date)
    spans: dict[uuid.UUID, list[tuple[datetime.date, datetime.date]]] = {
        route_id: [] for route_id in route_ids
    }
    for route_id, start, last in rides.values_list("route_id", "start_date", "last_day"):
        spans[route_id].append((max(start, from_date), last))
    return {route_id: _most_at_once(taken) for route_id, taken in spans.items()}


def rides_from(on: datetime.date) -> QuerySet[StudentTransportAssignment]:
    """Rides and requests that are not over before ``on``: what keeps a route or stop in use."""
    return seat_rides().filter(last_day__gte=on)
