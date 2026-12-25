from core.tenancy.features import registry

#: The one definition; every viewset's `required_feature` and every service gate imports it.
FEATURE = "module.library"

registry.register(
    FEATURE,
    "Library (catalogue, members, circulation, fines, stock audits).",
    default_enabled=False,
)
