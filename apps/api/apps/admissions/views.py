"""Shared view-layer surface for the admissions module.

Kept at the app root because every resource package's viewset uses both:

- ``FEATURE`` — the ``required_feature`` every viewset declares.
- ``STAFF_PERMISSIONS`` — the shared ``permission_classes`` stack.
"""

from __future__ import annotations

from rest_framework.permissions import IsAuthenticated

from core.api.permissions import RequiresModuleFeature
from core.rbac.permissions import DenyRestrictedPrincipals, HasPermissionKey

FEATURE = "module.admissions"

STAFF_PERMISSIONS = [
    IsAuthenticated,
    RequiresModuleFeature,
    HasPermissionKey,
    DenyRestrictedPrincipals,
]
