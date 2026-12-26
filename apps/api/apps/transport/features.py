from core.tenancy.features import registry

TRANSPORT_FEATURE = "module.transport"

registry.register(
    TRANSPORT_FEATURE,
    "Transport (vehicles, drivers, routes, student riders, maintenance and transport fees).",
    default_enabled=False,
)
