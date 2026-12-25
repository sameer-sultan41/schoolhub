"""Who rides, on which day, and how many seats that takes. Reads only."""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Collection
from itertools import accumulate
from typing import TYPE_CHECKING

from django.db.models import Q

from apps.transport.models import AssignmentStatus, StudentTransportAssignment

if TYPE_CHECKING:
    from django.db.models import QuerySet

DAY = datetime.timedelta(days=1)


def _runs_until(on: datetime.date) -> Q:
    """Not over before ``on``: a ride's last day is its own or the session's, if sooner."""
    return (Q(end_date__isnull=True) | Q(end_date__gte=on)) & Q(academic_session__end_date__gte=on)


def riding_on(
    queryset: QuerySet[StudentTransportAssignment], *, on: datetime.date
) -> QuerySet[StudentTransportAssignment]:
    """The rides under way on a day, by their dates: one ended for a later day still counts."""
    return queryset.filter(_runs_until(on), deleted_at__isnull=True, start_date__lte=on).exclude(
        status__in=[AssignmentStatus.PENDING, AssignmentStatus.REJECTED]
    )


def rides_from(on: datetime.date) -> QuerySet[StudentTransportAssignment]:
    """Every ride that takes a seat on ``on`` or later, requests included."""
    return (
        StudentTransportAssignment.objects.alive()
        .filter(_runs_until(on))
        .exclude(status=AssignmentStatus.REJECTED)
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
    rides = rides_from(from_date).filter(route_id__in=route_ids)
    if to_date is not None:
        rides = rides.filter(start_date__lte=to_date)
    spans: dict[uuid.UUID, list[tuple[datetime.date, datetime.date]]] = {
        route_id: [] for route_id in route_ids
    }
    rows = rides.values_list("route_id", "start_date", "end_date", "academic_session__end_date")
    for route_id, start, end, session_end in rows:
        last = min(end, session_end) if end else session_end
        spans[route_id].append((max(start, from_date), last))
    return {route_id: _most_at_once(taken) for route_id, taken in spans.items()}
