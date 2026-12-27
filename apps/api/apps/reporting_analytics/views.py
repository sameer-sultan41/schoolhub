"""Shared view-layer surface for the reporting module: the flag and the permission stack."""

from __future__ import annotations

from rest_framework.permissions import IsAuthenticated

from apps.reporting_analytics.features import FEATURE as FEATURE  # viewsets import it from here
from core.api.permissions import RequiresModuleFeature
from core.rbac.permissions import DenyRestrictedPrincipals, HasPermissionKey

STAFF_PERMISSIONS = [
    IsAuthenticated,
    RequiresModuleFeature,
    HasPermissionKey,
    DenyRestrictedPrincipals,
]
