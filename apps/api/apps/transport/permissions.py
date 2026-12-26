"""Permission keys for the transport module: docs/03-modules/transport.md §4.

Each key is registered in the PR that ships an endpoint for it.
"""

from core.rbac.registry import registry

SETTINGS_MANAGERS = ("transport_manager", "school_admin")
FLEET_MANAGERS = ("transport_manager",)
FLEET_VIEWERS = ("transport_manager", "school_admin")
ASSIGNMENT_APPROVERS = ("school_admin", "school_owner")
REPORT_EXPORTERS = ("transport_manager", "school_admin", "school_owner")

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
    "View routes, stops and manifests: with transport.route.update or transport.report.view, "
    "all in scope; otherwise only the routes one runs.",
    ("transport_manager", "transport_staff", "school_admin", "school_owner"),
)
registry.register("transport.route.create", "Add routes.", FLEET_MANAGERS)
registry.register(
    "transport.route.update", "Edit routes and stops; allocate vehicle and crew.", FLEET_MANAGERS
)
registry.register("transport.route.delete", "Delete routes.", FLEET_MANAGERS)

registry.register(
    "transport.trip-alert.create",
    "Tell today's riders that a route is running late.",
    ("transport_manager", "transport_staff"),
)

registry.register(
    "transport.assignment.view",
    "View student rides: a family its own, a driver their route's, a manager or approver all.",
    ("transport_manager", "transport_staff", *ASSIGNMENT_APPROVERS, "guardian", "student"),
)
registry.register(
    "transport.assignment.assign",
    "Assign students to routes, end their rides and delete mistakes.",
    FLEET_MANAGERS,
)
registry.register(
    "transport.assignment.approve",
    "Approve or reject a requested ride; never one's own request.",
    ASSIGNMENT_APPROVERS,
)

registry.register(
    "transport.maintenance.view", "View vehicle maintenance and its costs.", FLEET_MANAGERS
)
registry.register("transport.maintenance.create", "Schedule vehicle maintenance.", FLEET_MANAGERS)
registry.register(
    "transport.maintenance.update",
    "Edit, start, complete and cancel vehicle maintenance; completing sends its cost to finance.",
    FLEET_MANAGERS,
)

registry.register(
    "transport.report.view", "View the transport reports.", (*REPORT_EXPORTERS, "accountant")
)
registry.register("transport.report.export", "Export the transport reports.", REPORT_EXPORTERS)
