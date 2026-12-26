"""Route rules (transport.md §5.3)."""

from __future__ import annotations

import uuid

from django.db import transaction
from django.utils import timezone

from apps.transport.assignments.riders import rides_from
from apps.transport.models import Route, RouteStatus, RouteStop, TripShift
from apps.transport.notifications import route_changed
from core.api.exceptions import Conflict, DomainRuleViolation
from core.tenancy.dates import local_date_for

DUPLICATE_NAME = "Another route already has this name."
IN_USE = "Students ride this route. End their rides or move them to another route first."

OTHER_SHIFT = "This route does not run in the {shift}."


def assert_runs(route: Route, shift: TripShift) -> None:
    if not route.runs(shift):
        raise DomainRuleViolation({"shift": OTHER_SHIFT.format(shift=shift.label.lower())})


def _assert_name_free(name: str, *, exclude: uuid.UUID | None = None) -> None:
    """A readable 409; the unique constraint decides a race."""
    same = Route.objects.alive().filter(name=name)
    if exclude is not None:
        same = same.exclude(pk=exclude)
    if same.exists():
        raise Conflict(DUPLICATE_NAME)


def create_route(*, data: dict, tenant_id: uuid.UUID, actor_id: uuid.UUID) -> Route:
    _assert_name_free(data["name"])
    return Route.objects.create(
        **data, tenant_id=tenant_id, created_by=actor_id, updated_by=actor_id
    )


def _assert_nobody_rides(route: Route) -> None:
    if rides_from(local_date_for(route.tenant_id)).filter(route=route).exists():
        raise Conflict(IN_USE)


def update_route(*, route: Route, data: dict, actor_id: uuid.UUID) -> Route:
    """Edit a route locked by `lock_route`."""
    if "name" in data:
        _assert_name_free(data["name"], exclude=route.pk)
    if data.get("status") == RouteStatus.INACTIVE and route.status != RouteStatus.INACTIVE:
        # Families would go on being billed for a route that no longer runs.
        _assert_nobody_rides(route)
    shift_changes = "shift" in data and data["shift"] != route.shift
    for field, value in data.items():
        setattr(route, field, value)
    route.updated_by = actor_id
    route.save(update_fields=[*data, "updated_by", "updated_at"])
    if shift_changes:
        route_changed(tenant_id=route.tenant_id, route_id=route.pk)
    return route


@transaction.atomic
def delete_route(*, route: Route, actor_id: uuid.UUID) -> None:
    """Soft-delete a route locked by `lock_route`, with its stops."""
    _assert_nobody_rides(route)
    now = timezone.now()
    RouteStop.objects.alive().filter(route=route).update(
        deleted_at=now, updated_by=actor_id, updated_at=now
    )
    route.deleted_at = now
    route.updated_by = actor_id
    route.save(update_fields=["deleted_at", "updated_by", "updated_at"])
