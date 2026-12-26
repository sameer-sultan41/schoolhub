"""Route rules (transport.md §5.3)."""

from __future__ import annotations

import uuid

from django.db import transaction
from django.utils import timezone

from apps.transport.models import Route, RouteStop
from core.api.exceptions import Conflict

DUPLICATE_NAME = "Another route already has this name."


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


def update_route(*, route: Route, data: dict, actor_id: uuid.UUID) -> Route:
    """Edit a route locked by `lock_route`."""
    if "name" in data:
        _assert_name_free(data["name"], exclude=route.pk)
    for field, value in data.items():
        setattr(route, field, value)
    route.updated_by = actor_id
    route.save(update_fields=[*data, "updated_by", "updated_at"])
    return route


@transaction.atomic
def delete_route(*, route: Route, actor_id: uuid.UUID) -> None:
    """Soft-delete a route locked by `lock_route`, with its stops."""
    now = timezone.now()
    RouteStop.objects.alive().filter(route=route).update(
        deleted_at=now, updated_by=actor_id, updated_at=now
    )
    route.deleted_at = now
    route.updated_by = actor_id
    route.save(update_fields=["deleted_at", "updated_by", "updated_at"])
