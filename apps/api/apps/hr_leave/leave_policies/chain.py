"""The approval chain of a leave policy (hr-leave.md §7, decision 2).

One validator, shared by the policy serializer and the `/hr-settings` default chain, and the
fallback order that says which chain a policy actually runs.
"""

from __future__ import annotations

from django.db.models import Q
from rest_framework import serializers

from apps.hr_leave.settings import services as settings_services
from apps.hr_leave.settings.services import (
    MAX_CHAIN_STEPS,
    MIN_CHAIN_STEPS,
    STEP_KINDS,
    STEP_REPORTS_TO,
    STEP_ROLE,
)
from core.rbac.models import Role
from core.tenancy.context import require_current_tenant_id
from core.tenancy.managers import TenantScopedQuerySet


def assignable_roles() -> TenantScopedQuerySet:
    """The roles a `role` step may name: a live custom role of this school or a platform default,
    never a platform or portal role. The one rule the validator and `approver-roles` share."""
    return Role.objects.filter(
        Q(tenant_id=require_current_tenant_id()) | Q(tenant__isnull=True),
        deleted_at__isnull=True,
        is_platform=False,
        is_restricted_principal=False,
    )


def _role_is_assignable(role_id: object) -> bool:
    return assignable_roles().filter(pk=role_id).exists()


def _step_errors(index: int, step: object) -> tuple[dict | None, list[str]]:
    """The normalised step (role id as a string) and the errors it earns."""
    where = f"Step {index + 1}"
    if not isinstance(step, dict):
        return None, [f"{where} must be an object."]
    kind = step.get("kind")
    if kind not in STEP_KINDS:
        return None, [f"{where} has an unknown kind; use one of {', '.join(STEP_KINDS)}."]
    extra = set(step) - {"kind", "role_id"}
    if extra:
        return None, [f"{where} has unknown keys: {', '.join(sorted(map(str, extra)))}."]
    role_id = step.get("role_id")
    if kind != STEP_ROLE:
        if role_id is not None:
            return None, [f"{where}: only a role step names a role."]
        return {"kind": kind}, []
    if not role_id:
        return None, [f"{where}: a role step needs a role_id."]
    try:
        role_id = serializers.UUIDField().to_internal_value(role_id)
    except serializers.ValidationError:
        return None, [f"{where}: role_id is not a valid id."]
    if not _role_is_assignable(role_id):
        return None, [f"{where}: this role does not exist."]
    return {"kind": kind, "role_id": str(role_id)}, []


def validate_chain(raw: list[dict]) -> list[dict]:
    """The chain as stored JSON, or a ValidationError naming every problem.

    1-5 steps; `kind` in reports_to / role / any; `role_id` required for, and only for, a
    role step, and a live role of this school (or a platform default, never a platform or
    portal role); at most one `reports_to`, and only as the first step. Needs a bound tenant.
    """
    if not isinstance(raw, list):
        raise serializers.ValidationError("An approval chain is a list of steps.")
    if not MIN_CHAIN_STEPS <= len(raw) <= MAX_CHAIN_STEPS:
        raise serializers.ValidationError(
            f"An approval chain has {MIN_CHAIN_STEPS} to {MAX_CHAIN_STEPS} steps."
        )
    steps: list[dict] = []
    errors: list[str] = []
    for index, step in enumerate(raw):
        normalised, step_errors = _step_errors(index, step)
        errors.extend(step_errors)
        if normalised is not None:
            steps.append(normalised)
    reports_to_at = [i for i, step in enumerate(raw) if _kind(step) == STEP_REPORTS_TO]
    if len(reports_to_at) > 1:
        errors.append("Only one step may be 'reports_to'.")
    elif reports_to_at and reports_to_at[0] != 0:
        errors.append("A 'reports_to' step can only be the first step.")
    if errors:
        raise serializers.ValidationError(errors)
    return steps


def _kind(step: object) -> object:
    return step.get("kind") if isinstance(step, dict) else None


def effective_chain(policy) -> list[dict]:
    """The chain a request under ``policy`` runs: its own, else the school default.

    The school default is `tenant_settings.hr.default_leave_approval_chain`, and when that is
    unset too, a single `any` step (decision 2). A stored chain that no longer validates
    structurally is treated as absent rather than failing a request.
    """
    own = policy.approval_chain
    if isinstance(own, list) and MIN_CHAIN_STEPS <= len(own) <= MAX_CHAIN_STEPS:
        return [dict(step) for step in own]
    return [dict(step) for step in settings_services.hr_settings().default_chain]
