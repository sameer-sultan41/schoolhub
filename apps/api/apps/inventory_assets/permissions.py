"""Permission keys for the inventory-assets module.

A key is registered with the first view that reads it, so the registry never offers a school
a key that does nothing.
"""

from core.rbac.registry import registry

registry.register(
    "inventory.setting.view",
    "View inventory settings (number patterns, approval tiers).",
    ("school_admin", "store_keeper"),
)
registry.register("inventory.setting.update", "Change inventory settings.", ("school_admin",))

STORE_ROLES = ("school_admin", "store_keeper")

registry.register(
    "inventory.supplier.view",
    "View suppliers.",
    # Library and transport records name a supplier from this register.
    (*STORE_ROLES, "librarian", "transport_manager"),
)
registry.register("inventory.supplier.create", "Create suppliers.", STORE_ROLES)
registry.register("inventory.supplier.update", "Update and deactivate suppliers.", STORE_ROLES)
registry.register(
    "inventory.asset-category.view", "View asset categories.", (*STORE_ROLES, "it_admin")
)
registry.register("inventory.asset-category.create", "Create asset categories.", STORE_ROLES)
registry.register(
    "inventory.asset-category.update", "Rename and move asset categories.", STORE_ROLES
)

registry.register(
    "inventory.asset.view", "View the asset register and asset photos.", (*STORE_ROLES, "it_admin")
)
registry.register("inventory.asset.create", "Register assets.", ("store_keeper",))
registry.register(
    "inventory.asset.update", "Edit assets and move them between campuses.", ("store_keeper",)
)
registry.register(
    "inventory.asset.assign", "Assign assets to staff or rooms and return them.", ("store_keeper",)
)
registry.register(
    "inventory.asset.dispose",
    "Dispose of assets, record them as lost and recover them.",
    ("school_admin",),
)

registry.register("inventory.maintenance.view", "View asset maintenance.", ("store_keeper",))
registry.register("inventory.maintenance.create", "Schedule asset maintenance.", ("store_keeper",))
registry.register(
    "inventory.maintenance.update",
    "Edit, start, complete and cancel asset maintenance, and send its cost to finance.",
    ("store_keeper",),
)
