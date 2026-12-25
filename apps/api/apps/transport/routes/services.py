"""Route rules (transport.md §5.3)."""

from __future__ import annotations

import uuid
from collections.abc import Callable

from django.db import transaction
from django.utils import timezone

from apps.transport.models import Route, RouteStop
from apps.transport.route_stops.services import lock_route
from core.api.exceptions import Conflict

DUPLICATE_NAME = "Another route already has this name."

type CampusCheck = Callable[[uuid.UUID | None], None]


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


@transaction.atomic
def update_route(
    *, route: Route, data: dict, actor_id: uuid.UUID, assert_reach: CampusCheck
) -> Route:
    locked = lock_route(route.pk)
    assert_reach(locked.campus_id)
    if "name" in data:
        _assert_name_free(data["name"], exclude=locked.pk)
    for field, value in data.items():
        setattr(locked, field, value)
    locked.updated_by = actor_id
    locked.save(update_fields=[*data, "updated_by", "updated_at"])
    return locked


@transaction.atomic
def delete_route(*, route: Route, actor_id: uuid.UUID, assert_reach: CampusCheck) -> None:
    """Soft-delete the route with its stops."""
    locked = lock_route(route.pk)
    assert_reach(locked.campus_id)
    now = timezone.now()
    RouteStop.objects.alive().filter(route=locked).update(
        deleted_at=now, updated_by=actor_id, updated_at=now
    )
    locked.deleted_at = now
    locked.updated_by = actor_id
    locked.save(update_fields=["deleted_at", "updated_by", "updated_at"])
