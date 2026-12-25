"""Permission keys for the transport module: docs/03-modules/transport.md §4.

Each key is registered in the PR that ships an endpoint for it.
"""

from core.rbac.registry import registry

SETTINGS_MANAGERS = ("transport_manager", "school_admin")
FLEET_MANAGERS = ("transport_manager",)
FLEET_VIEWERS = ("transport_manager", "school_admin")

registry.register(
    "transport.settings.view",
    "View the transport settings (part-month rule, assignment approval, fee head).",
    SETTINGS_MANAGERS,
)
registry.register(
    "transport.settings.update",
    "Edit the transport settings; the approval switch also needs school.settings.update.",
    SETTINGS_MANAGERS,
)

registry.register("transport.vehicle.view", "View vehicles and their documents.", FLEET_VIEWERS)
registry.register("transport.vehicle.create", "Add vehicles.", FLEET_MANAGERS)
registry.register("transport.vehicle.update", "Edit vehicles.", FLEET_MANAGERS)
registry.register("transport.vehicle.delete", "Retire vehicles.", FLEET_MANAGERS)

registry.register(
    "transport.driver.view",
    "View transport staff records (licence, verification).",
    ("transport_manager", "hr_staff"),
)
registry.register("transport.driver.create", "Add transport staff records.", FLEET_MANAGERS)
registry.register("transport.driver.update", "Edit transport staff records.", FLEET_MANAGERS)

registry.register(
    "transport.route.view",
    "View routes and stops; without transport.route.update, only the routes one runs.",
    ("transport_manager", "transport_staff"),
)
registry.register("transport.route.create", "Add routes.", FLEET_MANAGERS)
registry.register(
    "transport.route.update", "Edit routes and stops; allocate vehicle and crew.", FLEET_MANAGERS
)
registry.register("transport.route.delete", "Delete routes.", FLEET_MANAGERS)

registry.register(
    "transport.maintenance.view", "View vehicle maintenance and its costs.", FLEET_MANAGERS
)
registry.register("transport.maintenance.create", "Schedule vehicle maintenance.", FLEET_MANAGERS)
registry.register(
    "transport.maintenance.update",
    "Edit, start, complete and cancel vehicle maintenance; completing sends its cost to finance.",
    FLEET_MANAGERS,
)
