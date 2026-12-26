"""Shared view-layer constants for the transport resource packages."""

from __future__ import annotations

from rest_framework.permissions import IsAuthenticated

from apps.transport.features import TRANSPORT_FEATURE
from core.api.permissions import RequiresModuleFeature
from core.rbac.permissions import DenyRestrictedPrincipals, HasPermissionKey

FEATURE = TRANSPORT_FEATURE

STAFF_PERMISSIONS = [
    IsAuthenticated,
    RequiresModuleFeature,
    HasPermissionKey,
    DenyRestrictedPrincipals,
]
