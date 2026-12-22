"""Shared view-layer surface for the library module: the flag and the permission stack every
viewset in every resource package declares."""

from __future__ import annotations

from rest_framework.permissions import IsAuthenticated

from core.api.permissions import RequiresModuleFeature
from core.rbac.permissions import DenyRestrictedPrincipals, HasPermissionKey

FEATURE = "module.library"

CATALOGUE_VIEW = "library.book.view"
CATALOGUE_CREATE = "library.book.create"
CATALOGUE_UPDATE = "library.book.update"
CATALOGUE_DELETE = "library.book.delete"

STAFF_PERMISSIONS = [
    IsAuthenticated,
    RequiresModuleFeature,
    HasPermissionKey,
    DenyRestrictedPrincipals,
]
