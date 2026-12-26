"""Shared view-layer constants for the transport resource packages."""

from __future__ import annotations

from rest_framework.permissions import IsAuthenticated

from apps.transport.features import TRANSPORT_FEATURE
from core.api.permissions import RequiresModuleFeature
from core.rbac.permissions import DenyRestrictedPrincipals, HasPermissionKey

FEATURE = TRANSPORT_FEATURE

# Reads that families share; the viewset narrows the rows.
PORTAL_PERMISSIONS = [IsAuthenticated, RequiresModuleFeature, HasPermissionKey]
STAFF_PERMISSIONS = [*PORTAL_PERMISSIONS, DenyRestrictedPrincipals]
