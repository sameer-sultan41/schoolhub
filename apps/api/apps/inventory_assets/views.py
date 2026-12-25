"""Shared view-layer surface for the inventory-assets module, used by every resource package."""

from __future__ import annotations

from rest_framework.permissions import IsAuthenticated

from core.api.permissions import RequiresModuleFeature
from core.rbac.permissions import DenyRestrictedPrincipals, HasPermissionKey

FEATURE = "module.inventory"

STAFF_PERMISSIONS = [
    IsAuthenticated,
    RequiresModuleFeature,
    HasPermissionKey,
    DenyRestrictedPrincipals,
]
