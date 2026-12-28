"""Permission keys for the inventory-assets module.

A key is registered with the first view that reads it, so the registry never offers a school
a key that does nothing.
"""

from core.rbac.registry import registry
from core.rbac.roles import ALL_TENANT_ROLES, PORTAL_ROLES

registry.register(
    "inventory.setting.view",
    "View inventory settings (number patterns, approval tiers).",
    ("school_admin", "store_keeper"),
)
registry.register("inventory.setting.update", "Change inventory settings.", ("school_admin",))

STORE_ROLES = ("school_admin", "store_keeper")
REPORT_ROLES = (*STORE_ROLES, "it_admin", "school_owner")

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

registry.register(
    "inventory.asset.import", "Import assets from a spreadsheet.", (*STORE_ROLES, "it_admin")
)

registry.register("inventory.maintenance.view", "View asset maintenance.", ("store_keeper",))
registry.register("inventory.maintenance.create", "Schedule asset maintenance.", ("store_keeper",))
registry.register(
    "inventory.maintenance.update",
    "Edit, start, complete and cancel asset maintenance, and send its cost to finance.",
    ("store_keeper",),
)

registry.register(
    "inventory.stock-item.view",
    "View stock items, their balances and costs.",
    # The roles that approve stock changes, not only the one that keeps the store.
    (*STORE_ROLES, "school_owner"),
)
registry.register("inventory.stock-item.create", "Create stock items.", ("store_keeper",))
registry.register(
    "inventory.stock-item.update",
    "Edit stock items and correct a wrong opening cost.",
    ("store_keeper",),
)
registry.register(
    "inventory.stock-item.import", "Import stock items from a spreadsheet.", ("store_keeper",)
)
registry.register("inventory.stock-movement.view", "View stock movements.", STORE_ROLES)
registry.register(
    "inventory.stock-movement.create",
    "Issue, take back and transfer stock.",
    ("store_keeper",),
)
registry.register(
    "inventory.stock-movement.adjust",
    "Request stock adjustments and write-offs.",
    ("store_keeper",),
)
registry.register(
    "inventory.stock-adjustment.view",
    "View stock adjustments.",
    (*STORE_ROLES, "school_owner"),
)
registry.register(
    "inventory.stock-adjustment.approve",
    "Approve or reject stock adjustments another user requested.",
    ("school_admin", "school_owner"),
)
registry.register("inventory.stock-audit.view", "View stock audits.", STORE_ROLES)
registry.register("inventory.stock-audit.create", "Start stock audits.", ("store_keeper",))
registry.register(
    "inventory.stock-audit.update",
    "Enter the counts of a stock audit, close it and cancel it.",
    ("store_keeper",),
)
registry.register(
    "inventory.purchase-order.view",
    "View purchase orders and their supplier invoices.",
    (*STORE_ROLES, "school_owner"),
)
registry.register("inventory.purchase-order.create", "Draft purchase orders.", ("store_keeper",))
registry.register(
    "inventory.purchase-order.update",
    "Edit draft purchase orders, submit them, place approved ones, cancel and close short, and "
    "record supplier invoices.",
    ("store_keeper",),
)
registry.register(
    "inventory.purchase-order.approve",
    "Approve or reject submitted purchase orders.",
    ("school_admin", "school_owner"),
)
registry.register(
    "inventory.purchase-order.receive",
    "Record the goods received on a purchase order.",
    ("store_keeper",),
)

# Only ever the caller's own items, whatever scope the role is given.
ALL_STAFF = tuple(role for role in ALL_TENANT_ROLES if role not in PORTAL_ROLES)

registry.register(
    "inventory.custody.view", "View the school assets assigned to yourself.", ALL_STAFF
)
registry.register(
    "inventory.custody.report-fault", "Report a fault on an asset assigned to yourself.", ALL_STAFF
)
registry.register(
    "inventory.stock-request.view",
    "View the stock catalog and your own stock requests.",
    ALL_STAFF,
)
registry.register(
    "inventory.stock-request.create", "Request stock and cancel your own request.", ALL_STAFF
)
registry.register(
    "inventory.stock-request.fulfil",
    "View the stock requests of a campus and issue their items.",
    ("store_keeper",),
)
registry.register(
    "inventory.stock-request.approve",
    "View the stock requests of a campus and approve or reject them.",
    ("school_admin",),
)
registry.register("inventory.report.view", "View inventory reports.", REPORT_ROLES)
registry.register("inventory.report.export", "Export inventory reports.", REPORT_ROLES)
registry.register(
    "inventory.insight.view", "View the reorder and maintenance insights.", STORE_ROLES
)
