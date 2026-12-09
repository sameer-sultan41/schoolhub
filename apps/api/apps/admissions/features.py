from core.tenancy.features import registry

registry.register(
    "module.admissions",
    "Admissions (campaigns, enquiries, leads, applications, interviews, decisions).",
    default_enabled=False,
)
