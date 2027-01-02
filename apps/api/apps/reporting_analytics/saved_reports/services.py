"""Saving, sharing and copying a report's configuration."""

from __future__ import annotations

import copy
import uuid
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from typing import TYPE_CHECKING, Any

import psycopg
from django.db import IntegrityError, transaction
from django.db.models import Q, QuerySet
from django.utils import timezone
from rest_framework.exceptions import NotFound, ValidationError

from apps.reporting_analytics.audit import Change
from apps.reporting_analytics.catalog.engine import (
    config_as_json,
    parse_config,
    without_unused_period,
)
from apps.reporting_analytics.models import (
    NAME_MAX_LENGTH,
    SAVED_REPORT_NAME_UNIQUE,
    ReportVisibility,
    SavedReport,
)
from apps.reporting_analytics.people import live_assignments, staff_roles
from core.api.exceptions import Conflict, DomainRuleViolation
from core.reports.access import assert_can_run
from core.reports.registry import registry

if TYPE_CHECKING:
    from core.rbac.models import User
    from core.reports.types import Mode, ReportDefinition
    from core.tenancy.models import Tenant


def visible_reports(user: User) -> QuerySet[SavedReport]:
    """The user's own reports, and those shared with the school or one of their roles."""
    roles = live_assignments().filter(user_id=user.pk).values("role_id")
    return SavedReport.objects.alive().filter(
        Q(created_by=user.pk)
        | Q(visibility=ReportVisibility.TENANT)
        | Q(visibility=ReportVisibility.ROLE, shared_role__in=roles)
    )


def usable_definition(
    report_key: str, *, user: User, tenant: Tenant, mode: Mode
) -> ReportDefinition:
    """The report ``user`` may use so now. 422 when no module registers it any more."""
    try:
        definition = registry.get(report_key)
    except LookupError:
        raise DomainRuleViolation({"report_key": "This report is not available."}) from None
    assert_can_run(user=user, tenant_id=tenant.pk, definition=definition, mode=mode)
    return definition


def _checked_config(
    report_key: str, config: Mapping[str, Any], *, user: User, tenant: Tenant
) -> dict[str, Any]:
    definition = usable_definition(report_key, user=user, tenant=tenant, mode="view")
    return config_as_json(parse_config(definition, config, user=user, mode="view"))


@contextmanager
def _taken_name_as_field_error() -> Iterator[None]:
    """The unique index decides: two requests at once would both pass a query."""
    try:
        with transaction.atomic():
            yield
    except IntegrityError as error:
        cause = error.__cause__
        name = cause.diag.constraint_name if isinstance(cause, psycopg.Error) else None
        if name != SAVED_REPORT_NAME_UNIQUE:
            raise
        message = "You already have a saved report with this name."
        raise ValidationError({"name": [message]}) from error


def _sharing(visibility: str, role_id: uuid.UUID | None, *, tenant_id: uuid.UUID) -> dict[str, Any]:
    if visibility != ReportVisibility.ROLE:
        if role_id is not None:
            raise DomainRuleViolation({"shared_role_id": "Send a role only to share with one."})
        return {"visibility": visibility, "shared_role_id": None}
    if role_id is None:
        raise DomainRuleViolation({"shared_role_id": "Choose the role to share with."})
    if not staff_roles(tenant_id).filter(pk=role_id).exists():
        raise DomainRuleViolation({"shared_role_id": "This is not a staff role of your school."})
    return {"visibility": visibility, "shared_role_id": role_id}


def create_report(
    *,
    user: User,
    tenant: Tenant,
    name: str,
    report_key: str,
    config: Mapping[str, Any],
    visibility: str = ReportVisibility.PRIVATE,
    shared_role_id: uuid.UUID | None = None,
) -> SavedReport:
    """Save a report ``user`` can run now."""
    checked = _checked_config(report_key, config, user=user, tenant=tenant)
    sharing = _sharing(visibility, shared_role_id, tenant_id=tenant.pk)
    with _taken_name_as_field_error():
        return SavedReport.objects.create(
            tenant=tenant,
            created_by=user.pk,
            updated_by=user.pk,
            name=name,
            report_key=report_key,
            config=checked,
            **sharing,
        )


def lock_own_report(report_id: uuid.UUID, *, user: User) -> SavedReport | None:
    """The user's own live report, locked: deleting it and scheduling it take turns."""
    own = SavedReport.objects.alive().select_for_update(no_key=True)
    return own.filter(pk=report_id, created_by=user.pk).first()


def _locked(report: SavedReport, *, user: User) -> SavedReport:
    locked = lock_own_report(report.pk, user=user)
    if locked is None:
        raise NotFound()
    return locked


@transaction.atomic
def update_report(
    report: SavedReport, changes: Mapping[str, Any], *, user: User, tenant: Tenant
) -> Change[SavedReport]:
    """Rename, reconfigure or share. All but a rename and an unshare need access to the report."""
    report = _locked(report, user=user)
    before = copy.copy(report)
    fields: dict[str, Any] = {}
    if "name" in changes:
        fields["name"] = changes["name"]
    if "config" in changes:
        fields["config"] = _checked_config(
            report.report_key, changes["config"], user=user, tenant=tenant
        )
    if "visibility" in changes or "shared_role_id" in changes:
        visibility = changes.get("visibility", report.visibility)
        kept_role = report.shared_role_id if visibility == ReportVisibility.ROLE else None
        role_id = changes.get("shared_role_id", kept_role)
        fields |= _sharing(visibility, role_id, tenant_id=tenant.pk)
        if visibility != ReportVisibility.PRIVATE:
            usable_definition(report.report_key, user=user, tenant=tenant, mode="view")
    for name, value in fields.items():
        setattr(report, name, value)
    report.updated_by = user.pk
    with _taken_name_as_field_error():
        report.save(update_fields=[*fields, "updated_by", "updated_at"])
    return Change(before, report)


@transaction.atomic
def delete_report(report: SavedReport, *, user: User) -> SavedReport:
    """Soft delete. 409 while a schedule, paused or not, still sends it."""
    report = _locked(report, user=user)
    if report.schedules.alive().exists():
        raise Conflict("A schedule sends this report. Delete the schedule first.")
    report.deleted_at = timezone.now()
    report.updated_by = user.pk
    report.save(update_fields=["deleted_at", "updated_by", "updated_at"])
    return report


def _free_name(name: str, *, user: User) -> str:
    """``name``, or the first of "name (2)", "name (3)", … the user does not have yet."""
    own = SavedReport.objects.alive().filter(created_by=user.pk)
    taken = set(own.values_list("name", flat=True))
    candidate, number = name, 1
    while candidate in taken:
        number += 1
        suffix = f" ({number})"
        candidate = name[: NAME_MAX_LENGTH - len(suffix)] + suffix
    return candidate


def copy_report(
    report: SavedReport, *, name: str | None, user: User, tenant: Tenant
) -> SavedReport:
    """A private copy of the user's own, which they can change and schedule."""
    definition = usable_definition(report.report_key, user=user, tenant=tenant, mode="view")
    return create_report(
        user=user,
        tenant=tenant,
        name=name or _free_name(report.name, user=user),
        report_key=report.report_key,
        config=without_unused_period(definition, report.config),
    )
