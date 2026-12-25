"""Shared view-layer pieces for the certificates_documents resource packages."""

from drf_spectacular.utils import OpenApiParameter
from rest_framework.permissions import IsAuthenticated

from apps.certificates_documents.features import CERTIFICATES_FEATURE
from core.api.permissions import RequiresModuleFeature
from core.rbac.permissions import DenyRestrictedPrincipals, HasPermissionKey

FEATURE = CERTIFICATES_FEATURE
PORTAL_PERMISSIONS = [IsAuthenticated, RequiresModuleFeature, HasPermissionKey]
STAFF_PERMISSIONS = [*PORTAL_PERMISSIONS, DenyRestrictedPrincipals]
IDEMPOTENCY_KEY = OpenApiParameter(
    "Idempotency-Key",
    str,
    OpenApiParameter.HEADER,
    description="A repeat with the same key within 24 hours gets the first answer again.",
)
