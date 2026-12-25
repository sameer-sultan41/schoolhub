"""Who may use a report or a home-page figure. Every read, export and delivery asks here."""

from __future__ import annotations

import uuid
from collections.abc import Callable, Iterable

from rest_framework.exceptions import PermissionDenied

from core.api.exceptions import ModuleDisabled
from core.rbac.models import User
from core.rbac.permissions import effective_permission_keys, is_restricted_principal
from core.reports.registry import registry
from core.reports.tiles import TileDefinition, tiles
from core.reports.types import Mode, ReportDefinition
from core.tenancy.features import is_feature_enabled

# Registered by `apps/reporting_analytics`, which `core` may not import (ADR-0013).
REPORTS_FEATURE = "module.reports"
RUN_KEY = "reports.report.run"
EXPORT_KEY = "reports.report.export"
DASHBOARD_KEY = "reports.dashboard.view"


def source_keys(definition: ReportDefinition, mode: Mode) -> tuple[str, ...]:
    """The source module's scope keys a use of the report needs: an export needs both."""
    if mode == "export":
        return (definition.view_key, definition.export_key)
    return (definition.view_key,)


def required_keys(definition: ReportDefinition, mode: Mode) -> frozenset[str]:
    own_key = EXPORT_KEY if mode == "export" else RUN_KEY
    return frozenset({own_key, *source_keys(definition, mode), *definition.also_keys})


def _is_staff_member(user: User, tenant_id: uuid.UUID) -> bool:
    # Portal roles hold some source keys (`exams.result.view`), and builders do not expect them.
    return (
        user.is_active
        and user.deleted_at is None
        and user.tenant_id == tenant_id
        and not is_restricted_principal(user)
    )


def _assert_allowed(
    user: User, tenant_id: uuid.UUID, *, features: Iterable[str], keys: frozenset[str]
) -> None:
    if not _is_staff_member(user, tenant_id):
        raise PermissionDenied()
    for feature in (REPORTS_FEATURE, *features):
        if not is_feature_enabled(feature, tenant_id=tenant_id):
            raise ModuleDisabled()
    if not keys <= effective_permission_keys(user):
        raise PermissionDenied()


def _allowed[T: (ReportDefinition, TileDefinition)](
    user: User, tenant_id: uuid.UUID, definitions: list[T], keys: Callable[[T], frozenset[str]]
) -> list[T]:
    """The definitions `_assert_allowed` would let through, in their own order."""
    if not _is_staff_member(user, tenant_id):
        return []
    # Each key set and flag is one cache read, so read them once for the whole list.
    held = effective_permission_keys(user)
    features = {REPORTS_FEATURE}.union(*(definition.features for definition in definitions))
    enabled = {key for key in features if is_feature_enabled(key, tenant_id=tenant_id)}
    return [
        definition
        for definition in definitions
        if {REPORTS_FEATURE, *definition.features} <= enabled and keys(definition) <= held
    ]


def assert_can_run(
    *, user: User, tenant_id: uuid.UUID, definition: ReportDefinition, mode: Mode
) -> None:
    """Refuse unless ``user`` may use the report now: 403 `module_disabled` or `permission_denied`.

    Call it with the tenant bound. A lost key gives a source builder no rows rather than an
    error, so nothing after this check would notice.
    """
    _assert_allowed(
        user, tenant_id, features=definition.features, keys=required_keys(definition, mode)
    )


def runnable(user: User, tenant_id: uuid.UUID) -> list[ReportDefinition]:
    """The reports `assert_can_run` would let ``user`` view, by key."""
    return _allowed(
        user, tenant_id, registry.all(), lambda definition: required_keys(definition, "view")
    )


def _tile_keys(tile: TileDefinition) -> frozenset[str]:
    return required_keys(registry.get(tile.report_key), "view") | {DASHBOARD_KEY}


def assert_can_see_tile(*, user: User, tenant_id: uuid.UUID, tile: TileDefinition) -> None:
    """Refuse a home-page figure unless ``user`` may also run the report it opens."""
    _assert_allowed(user, tenant_id, features=tile.features, keys=_tile_keys(tile))


def visible_tiles(user: User, tenant_id: uuid.UUID) -> list[TileDefinition]:
    """The tiles `assert_can_see_tile` would let ``user`` read, by key."""
    return _allowed(user, tenant_id, tiles.all(), _tile_keys)
