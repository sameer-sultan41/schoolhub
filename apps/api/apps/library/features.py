from core.tenancy.features import registry

registry.register(
    "module.library",
    "Library (catalogue, members, circulation, fines, stock audits).",
    default_enabled=False,
)
