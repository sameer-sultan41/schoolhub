"""Shared view-layer surface for the admissions module.

Kept at the app root because every resource package's viewset uses both:

- ``FEATURE`` — the ``required_feature`` every viewset declares.
- ``STAFF_PERMISSIONS`` — the shared ``permission_classes`` stack.
- ``HoldsAlsoRequiredKeys`` — the all-of check for an action that needs keys beyond its
  route key (D11's `:enroll` also needs `students.student.create`).
"""

from __future__ import annotations

from rest_framework.permissions import BasePermission, IsAuthenticated

from core.api.permissions import RequiresModuleFeature
from core.rbac.permissions import (
    DenyRestrictedPrincipals,
    HasPermissionKey,
    effective_permission_keys,
)

FEATURE = "module.admissions"

STAFF_PERMISSIONS = [
    IsAuthenticated,
    RequiresModuleFeature,
    HasPermissionKey,
    DenyRestrictedPrincipals,
]


class HoldsAlsoRequiredKeys(BasePermission):
    """403 unless the caller holds every key in ``view.also_required_permissions[action]``.

    The RBAC layer's declarations are one key or `AnyOf`; this adds all-of for the few
    actions that act in another module's name (§17), checked with the route key before
    the handler runs, so a refusal never follows a side effect.

    Fails closed when the action has no route key in ``required_permission_map``: the
    route check would then fall back to the view key, and the extra keys alone would
    stand in for the action's own.
    """

    message = "You do not have permission to perform this action."

    def has_permission(self, request, view) -> bool:
        action = getattr(view, "action", None)
        extra = getattr(view, "also_required_permissions", {}).get(action)
        if not extra:
            return True
        if action not in getattr(view, "required_permission_map", {}):
            return False
        held = effective_permission_keys(request.user)
        return all(key in held for key in extra)
