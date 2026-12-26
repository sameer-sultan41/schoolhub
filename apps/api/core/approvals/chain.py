"""The shape of an approval chain, shared by every module that stores one (ADR-0047).

A chain is JSON: a list of `{"kind", "role_id"?}` steps, copied into the module's own approvals
table when a request is submitted. This module owns the shape and its one validator; which chain
applies, and what a decision does, stay with the module.
"""

from __future__ import annotations

from django.db import models
from django.db.models import Q
from rest_framework import serializers

from core.rbac.models import Role
from core.tenancy.context import require_current_tenant_id
from core.tenancy.managers import TenantScopedQuerySet


class StepKind(models.TextChoices):
    """The kinds of approval step."""

    REPORTS_TO = "reports_to", "The subject's manager"
    ROLE = "role", "A holder of a role"
    ANY = "any", "Any holder of the approve key"


STEP_REPORTS_TO = StepKind.REPORTS_TO.value
STEP_ROLE = StepKind.ROLE.value
STEP_ANY = StepKind.ANY.value
STEP_KINDS = tuple(StepKind.values)

MIN_CHAIN_STEPS = 1
MAX_CHAIN_STEPS = 5
# The chain to run when a school sets none: any holder of the module's approve key.
DEFAULT_CHAIN: tuple[dict, ...] = ({"kind": STEP_ANY},)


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


def validate_chain(raw: list[dict], *, allow_reports_to: bool = True) -> list[dict]:
    """The chain as stored JSON, or a ValidationError naming every problem.

    1-5 steps; `kind` in reports_to / role / any; `role_id` required for, and only for, a
    role step, and a live role of this school (or a platform default, never a platform or
    portal role); at most one `reports_to`, and only as the first step, or none at all when
    ``allow_reports_to`` is false (a subject with no manager). A role step needs a bound tenant.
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
    if reports_to_at and not allow_reports_to:
        errors.append("A 'reports_to' step is not allowed here.")
    elif len(reports_to_at) > 1:
        errors.append("Only one step may be 'reports_to'.")
    elif reports_to_at and reports_to_at[0] != 0:
        errors.append("A 'reports_to' step can only be the first step.")
    if errors:
        raise serializers.ValidationError(errors)
    return steps


def _kind(step: object) -> object:
    return step.get("kind") if isinstance(step, dict) else None


def _is_stored_step(step: object, *, allow_reports_to: bool) -> bool:
    if not isinstance(step, dict) or step.get("kind") not in STEP_KINDS:
        return False
    if step["kind"] == STEP_REPORTS_TO and not allow_reports_to:
        return False
    return (step["kind"] == STEP_ROLE) == bool(step.get("role_id"))


def stored_chain(chain: object, *, allow_reports_to: bool = True) -> tuple[dict, ...] | None:
    """A chain already in settings, or None when it is malformed, so the caller can fall back.

    Checks the shape only, with no query: `validate_chain` checked the roles when it was saved.
    """
    if not isinstance(chain, list) or not MIN_CHAIN_STEPS <= len(chain) <= MAX_CHAIN_STEPS:
        return None
    if not all(_is_stored_step(step, allow_reports_to=allow_reports_to) for step in chain):
        return None
    return tuple(chain)
