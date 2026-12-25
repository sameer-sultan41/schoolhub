"""Stop rules: order, times and fees (transport.md §5.3, §11)."""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Sequence
from itertools import pairwise

from django.db import models, transaction
from django.http import Http404
from django.utils import timezone

from apps.transport.models import Route, RouteStop
from core.api.exceptions import DomainRuleViolation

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

    The afternoon run may drop in the same order or in reverse, so drop times that only ever
    go backwards are in order too.
    """
    pickups = _out_of_order([(stop.pk, stop.pickup_time) for stop in stops])
    drops = _out_of_order([(stop.pk, stop.drop_time) for stop in stops])
    if not _out_of_order([(stop.pk, stop.drop_time) for stop in reversed(stops)]):
        drops = set()
    return {
        stop.pk: [
            *([StopWarning.PICKUP_OUT_OF_ORDER] if stop.pk in pickups else []),
            *([StopWarning.DROP_OUT_OF_ORDER] if stop.pk in drops else []),
        ]
        for stop in stops
    }


def lock_route(route_id: uuid.UUID) -> Route:
    """The route row, which every change to its stops, crew or riders is serialised on."""
    route = Route.objects.select_for_update().alive().filter(pk=route_id).first()
    if route is None:
        raise Http404("No such route.")
    return route


def live_stops(route_id: uuid.UUID) -> list[RouteStop]:
    return list(RouteStop.objects.alive().filter(route_id=route_id).order_by("sequence"))


@transaction.atomic
def add_stop(*, route: Route, data: dict, actor_id: uuid.UUID) -> RouteStop:
    """Append a stop; `:reorder-stops` moves it."""
    lock_route(route.pk)
    last = RouteStop.objects.alive().filter(route=route).aggregate(last=models.Max("sequence"))
    return RouteStop.objects.create(
        **data,
        route=route,
        sequence=(last["last"] or 0) + 1,
        tenant_id=route.tenant_id,
        created_by=actor_id,
        updated_by=actor_id,
    )


def _lock_stop(stop: RouteStop) -> RouteStop:
    lock_route(stop.route_id)
    locked = RouteStop.objects.alive().filter(pk=stop.pk).first()
    if locked is None:
        raise Http404("No such stop.")
    return locked


@transaction.atomic
def update_stop(*, stop: RouteStop, data: dict, actor_id: uuid.UUID) -> RouteStop:
    stop = _lock_stop(stop)
    for field, value in data.items():
        setattr(stop, field, value)
    stop.updated_by = actor_id
    stop.save(update_fields=[*data, "updated_by", "updated_at"])
    return stop


@transaction.atomic
def delete_stop(*, stop: RouteStop, actor_id: uuid.UUID) -> None:
    stop = _lock_stop(stop)
    stop.deleted_at = timezone.now()
    stop.updated_by = actor_id
    stop.save(update_fields=["deleted_at", "updated_by", "updated_at"])


@transaction.atomic
def reorder_stops(
    *, route: Route, stop_ids: list[uuid.UUID], actor_id: uuid.UUID
) -> list[RouteStop]:
    """Make the route's stops exactly ``stop_ids``, in that order."""
    lock_route(route.pk)
    live = {stop.pk: stop for stop in live_stops(route.pk)}
    if len(stop_ids) != len(live) or set(stop_ids) != live.keys():
        raise DomainRuleViolation({"stop_ids": WRONG_STOP_LIST})

    ordered = [live[pk] for pk in stop_ids]
    # Two passes: the unique constraint is checked row by row, so park the old numbers first.
    RouteStop.objects.alive().filter(route=route).update(sequence=-models.F("sequence"))
    now = timezone.now()
    for sequence, stop in enumerate(ordered, start=1):
        stop.sequence = sequence
        stop.updated_by = actor_id
        stop.updated_at = now
    RouteStop.objects.bulk_update(ordered, ["sequence", "updated_by", "updated_at"])
    return ordered
