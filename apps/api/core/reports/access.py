"""Who may run or export a report. Every run, export, download and delivery asks here."""

from __future__ import annotations

import uuid

from rest_framework.exceptions import PermissionDenied

from core.api.exceptions import ModuleDisabled
from core.rbac.models import User
from core.rbac.permissions import effective_permission_keys, is_restricted_principal
from core.reports.registry import registry
from core.reports.types import Mode, ReportDefinition
from core.tenancy.features import is_feature_enabled

# Registered by `apps/reporting_analytics`, which `core` may not import (ADR-0013).
REPORTS_FEATURE = "module.reports"
RUN_KEY = "reports.report.run"
EXPORT_KEY = "reports.report.export"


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


def assert_can_run(
    *, user: User, tenant_id: uuid.UUID, definition: ReportDefinition, mode: Mode
) -> None:
    """Refuse unless ``user`` may use the report now: 403 `module_disabled` or `permission_denied`.

    Call it with the tenant bound. A lost key gives a source builder no rows rather than an
    error, so nothing after this check would notice.
    """
    if not _is_staff_member(user, tenant_id):
        raise PermissionDenied()
    for feature in (REPORTS_FEATURE, *definition.features):
        if not is_feature_enabled(feature, tenant_id=tenant_id):
            raise ModuleDisabled()
    if not required_keys(definition, mode) <= effective_permission_keys(user):
        raise PermissionDenied()


def runnable(user: User, tenant_id: uuid.UUID) -> list[ReportDefinition]:
    """The reports `assert_can_run` would let ``user`` view, by key."""
    if not _is_staff_member(user, tenant_id):
        return []
    definitions = registry.all()
    # Each key set and flag is one cache read, so read them once for the whole catalog.
    held = effective_permission_keys(user)
    features = {REPORTS_FEATURE}.union(*(definition.features for definition in definitions))
    enabled = {key for key in features if is_feature_enabled(key, tenant_id=tenant_id)}
    return [
        definition
        for definition in definitions
        if {REPORTS_FEATURE, *definition.features} <= enabled
        and required_keys(definition, "view") <= held
    ]
