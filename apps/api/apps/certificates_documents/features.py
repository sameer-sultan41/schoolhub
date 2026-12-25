"""The module's feature flags, registered at startup."""

from core.tenancy.features import registry

CERTIFICATES_FEATURE = "module.certificates"

registry.register(
    CERTIFICATES_FEATURE,
    "Certificates and documents (templates, approvals, issued certificates, verification).",
    default_enabled=False,
)

TEMPLATE_DRAFT_FEATURE = registry.register(
    "ai.certificate-template-draft",
    "AI-drafted wording for certificate and letter templates.",
    default_enabled=False,
).key
