"""Stop rules: order, times and fees (transport.md §5.3, §11)."""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Sequence
from itertools import pairwise

from django.db import models, transaction
from django.http import Http404
from django.utils import timezone

from apps.transport.assignments.riders import rides_from
from apps.transport.models import Route, RouteStop
from apps.transport.notifications import route_changed
from apps.transport.scope import CampusCheck
from core.api.exceptions import Conflict, DomainRuleViolation
from core.tenancy.dates import local_date_for

IN_USE = "Students use this stop. Move them to another stop first."
WRONG_STOP_LIST = "List every stop of this route exactly once."


class StopWarning(models.TextChoices):
    """A time that breaks the route's order. Shown, never refused (§11)."""

    PICKUP_OUT_OF_ORDER = "pickup_out_of_order", "Pickup time is earlier than the stop before"
    DROP_OUT_OF_ORDER = "drop_out_of_order", "Drop time is out of order"


def _out_of_order(times: Sequence[tuple[uuid.UUID, datetime.time | None]]) -> set[uuid.UUID]:
    """The stops whose time is earlier than the last timed stop before them."""
    timed = [(pk, at) for pk, at in times if at is not None]
    return {pk for (_, before), (pk, at) in pairwise(timed) if at < before}


def stop_time_warnings(stops: Sequence[RouteStop]) -> dict[uuid.UUID, list[StopWarning]]:
    """Per stop, for one route's stops in sequence order.

    The afternoon run may drop in the same order or in reverse. The direction with fewer
    breaks is taken as the intended one.
    """
    pickups = _out_of_order([(stop.pk, stop.pickup_time) for stop in stops])
    drop_times = [(stop.pk, stop.drop_time) for stop in stops]
    drops = min(_out_of_order(drop_times), _out_of_order(drop_times[::-1]), key=len)
    return {
        stop.pk: [
            *([StopWarning.PICKUP_OUT_OF_ORDER] if stop.pk in pickups else []),
            *([StopWarning.DROP_OUT_OF_ORDER] if stop.pk in drops else []),
        ]
        for stop in stops
    }


def lock_route(
    route_id: uuid.UUID, assert_reach: CampusCheck, *, include_deleted: bool = False
) -> Route:
    """The live route under a lock, checked on the campus it is on now.

    Every change to a route, its stops, crew or riders takes this lock first. The services
    below expect the route it returns. ``include_deleted`` is for correcting an old ride, which
    outlives its route.
    """
    routes = Route.objects.all() if include_deleted else Route.objects.alive()
    route = routes.select_for_update().filter(pk=route_id).first()
    if route is None:
        raise Http404("No such route.")
    assert_reach(route.campus_id)
    return route


def live_stops(route_id: uuid.UUID) -> list[RouteStop]:
    return list(RouteStop.objects.alive().filter(route_id=route_id).order_by("sequence"))


def add_stop(*, route: Route, data: dict, actor_id: uuid.UUID) -> RouteStop:
    """Append a stop; `:reorder-stops` moves it."""
    last = RouteStop.objects.alive().filter(route=route).aggregate(last=models.Max("sequence"))
    stop = RouteStop.objects.create(
        **data,
        route=route,
        sequence=(last["last"] or 0) + 1,
        tenant_id=route.tenant_id,
        created_by=actor_id,
        updated_by=actor_id,
    )
    route_changed(tenant_id=route.tenant_id, route_id=route.pk)
    return stop


def update_stop(*, stop: RouteStop, data: dict, actor_id: uuid.UUID) -> RouteStop:
    times_change = any(
        field in data and data[field] != getattr(stop, field)
        for field in ("pickup_time", "drop_time")
    )
    for field, value in data.items():
        setattr(stop, field, value)
    stop.updated_by = actor_id
    stop.save(update_fields=[*data, "updated_by", "updated_at"])
    if times_change:
        route_changed(tenant_id=stop.tenant_id, route_id=stop.route_id)
    return stop


def delete_stop(*, stop: RouteStop, actor_id: uuid.UUID) -> None:
    used = models.Q(pickup_stop=stop) | models.Q(drop_stop=stop)
    if rides_from(local_date_for(stop.tenant_id)).filter(used).exists():
        raise Conflict(IN_USE)
    stop.deleted_at = timezone.now()
    stop.updated_by = actor_id
    stop.save(update_fields=["deleted_at", "updated_by", "updated_at"])
    route_changed(tenant_id=stop.tenant_id, route_id=stop.route_id)


@transaction.atomic
def reorder_stops(
    *, route: Route, stop_ids: list[uuid.UUID], actor_id: uuid.UUID
) -> list[RouteStop]:
    """Make the route's stops exactly ``stop_ids``, in that order."""
    live = {stop.pk: stop for stop in live_stops(route.pk)}
    if len(stop_ids) != len(live) or set(stop_ids) != live.keys():
        raise DomainRuleViolation({"stop_ids": WRONG_STOP_LIST})

    ordered = [live[pk] for pk in stop_ids]
    if stop_ids == list(live):
        return ordered
    # Two passes: the unique constraint is checked row by row, so park the old numbers first.
    RouteStop.objects.alive().filter(route=route).update(sequence=-models.F("sequence"))
    now = timezone.now()
    for sequence, stop in enumerate(ordered, start=1):
        stop.sequence = sequence
        stop.updated_by = actor_id
        stop.updated_at = now
    RouteStop.objects.bulk_update(ordered, ["sequence", "updated_by", "updated_at"])
    route_changed(tenant_id=route.tenant_id, route_id=route.pk)
    return ordered
