"""Shared view-layer pieces for the certificates_documents resource packages."""

from rest_framework.permissions import IsAuthenticated

from apps.certificates_documents.features import CERTIFICATES_FEATURE
from core.api.permissions import RequiresModuleFeature
from core.rbac.permissions import DenyRestrictedPrincipals, HasPermissionKey

FEATURE = CERTIFICATES_FEATURE
PORTAL_PERMISSIONS = [IsAuthenticated, RequiresModuleFeature, HasPermissionKey]
STAFF_PERMISSIONS = [*PORTAL_PERMISSIONS, DenyRestrictedPrincipals]
