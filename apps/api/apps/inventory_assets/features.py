from core.tenancy.features import registry

registry.register(
    "module.inventory",
    "Inventory and assets (stock, assets, suppliers, purchase orders).",
    default_enabled=False,
)
