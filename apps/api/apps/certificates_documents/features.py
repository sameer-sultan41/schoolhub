"""The module's feature flag, registered at startup."""

from core.tenancy.features import registry

CERTIFICATES_FEATURE = "module.certificates"

registry.register(
    CERTIFICATES_FEATURE,
    "Certificates and documents (templates, approvals, issued certificates, verification).",
    default_enabled=False,
)
