"""Whether a recipient may still have the file they were sent.

The file holds the rows they reached when it was made. Losing a key, a filter's record or part of
a scope since then closes it; the report itself stays open to them as far as they reach now.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from rest_framework import status
from rest_framework.exceptions import PermissionDenied

from apps.reporting_analytics.catalog.engine import parse_stored_config
from core.api.exceptions import CodedAPIException, DomainRuleViolation, ModuleDisabled
from core.rbac.permissions import scopes_for
from core.reports.access import assert_can_run, source_keys
from core.reports.registry import registry

if TYPE_CHECKING:
    from apps.reporting_analytics.models import ReportDelivery
    from core.rbac.models import User
    from core.reports.types import ReportDefinition

type Scopes = dict[str, dict[str, list[str]]]


class ReportAccessChanged(CodedAPIException):
    status_code = status.HTTP_403_FORBIDDEN
    default_detail = (
        "What you can see has changed since this file was made. Open the report to see it as it "
        "is for you now."
    )
    default_code = "report_access_changed"


def export_scopes(user: User, definition: ReportDefinition) -> Scopes:
    """The user's record scopes under each source key of an export, as JSON that compares equal.

    An `assigned` scope names no sections, so a change of someone's sections does not show in it.
    """
    return {
        key: {
            scope: sorted(str(ref) for ref in refs if ref is not None)
            for scope, refs in sorted(scopes_for(user, key).items())
        }
        for key in source_keys(definition, "export")
    }


def assert_reach_unchanged(
    delivery: ReportDelivery, *, user: User, definition: ReportDefinition
) -> None:
    """Refuse a file with rows or a filter the recipient may not reach now.

    Call `assert_can_run` first: this resolves references.
    """
    try:
        parse_stored_config(definition, delivery.config, user=user, mode="export")
    except DomainRuleViolation:
        raise ReportAccessChanged() from None
    if export_scopes(user, definition) != delivery.scopes:
        raise ReportAccessChanged()


def may_have_file(delivery: ReportDelivery, *, user: User) -> bool:
    """Whether the download would accept ``user``, the recipient, as far as access goes."""
    try:
        definition = registry.get(delivery.report_key)
        assert_can_run(
            user=user, tenant_id=delivery.tenant_id, definition=definition, mode="export"
        )
        assert_reach_unchanged(delivery, user=user, definition=definition)
    except LookupError, PermissionDenied, ModuleDisabled, ReportAccessChanged:
        return False
    return True
