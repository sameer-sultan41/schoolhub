"""Who rides, on which day, and how many seats that takes. Reads only."""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Collection, Iterable
from decimal import Decimal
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


def monthly_fee(ride: StudentTransportAssignment) -> Decimal | None:
    """The pickup stop's fee, else the route's; None when neither is set. Zero is a free ride."""
    stop_fee = ride.pickup_stop.fee_amount
    return stop_fee if stop_fee is not None else ride.route.default_fee_amount


type Span = tuple[datetime.date, datetime.date]


def _merged(spans: Iterable[Span]) -> list[Span]:
    """One student's days as separate spans, so a ride and its replacement share a seat."""
    merged: list[Span] = []
    for first, last in sorted(spans):
        if merged and first <= merged[-1][1] + DAY:
            merged[-1] = (merged[-1][0], max(merged[-1][1], last))
        else:
            merged.append((first, last))
    return merged


def seats_taken(students: Iterable[Iterable[Span]]) -> int:
    """The most students on board on any one day, given each one's spans."""
    changes: list[tuple[datetime.date, int]] = []
    for spans in students:
        for first, last in _merged(spans):
            # The day after the last one frees the seat; -1 sorts before +1 on the same day.
            changes += [(first, 1), (last + DAY, -1)]
    return max(accumulate(change for _, change in sorted(changes)), default=0)


def rider_spans(
    route_ids: Collection[uuid.UUID],
    *,
    from_date: datetime.date,
    to_date: datetime.date | None = None,
) -> dict[uuid.UUID, dict[uuid.UUID, list[Span]]]:
    """Per route and student, the days a seat is taken from ``from_date``. One query.

    ``to_date`` leaves out the rides that start after it.
    """
    rides = rides_from(from_date).filter(route_id__in=route_ids)
    if to_date is not None:
        rides = rides.filter(start_date__lte=to_date)
    found: dict[uuid.UUID, dict[uuid.UUID, list[Span]]] = {pk: {} for pk in route_ids}
    rows = rides.values_list(
        "route_id", "student_id", "start_date", "end_date", "academic_session__end_date"
    )
    for route_id, student_id, start, end, session_end in rows:
        last = min(end, session_end) if end else session_end
        found[route_id].setdefault(student_id, []).append((max(start, from_date), last))
    return found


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
    spans = rider_spans(route_ids, from_date=from_date, to_date=to_date)
    return {route_id: seats_taken(riders.values()) for route_id, riders in spans.items()}
