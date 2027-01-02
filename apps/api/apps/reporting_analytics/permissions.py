"""Permission keys for reporting — docs/03-modules/reporting-analytics.md §4."""

from core.rbac.registry import registry
from core.rbac.roles import ALL_TENANT_ROLES, PORTAL_ROLES, SCHOOL_OWNER
from core.reports.access import DASHBOARD_KEY, EXPORT_KEY, RUN_KEY

QUERY_KEY = "reports.nl-query.query"

ALL_STAFF = tuple(role for role in ALL_TENANT_ROLES if role not in PORTAL_ROLES)
EXPORTERS = (SCHOOL_OWNER, "school_admin", "principal", "accountant", "hr_staff")
SCHEDULERS = (SCHOOL_OWNER, "school_admin", "accountant", "principal")
LEADERS = (SCHOOL_OWNER, "school_admin", "principal", "vice_principal")

SAVED_VIEW = "reports.saved-report.view"
SAVED_CREATE = "reports.saved-report.create"
SAVED_UPDATE = "reports.saved-report.update"
SAVED_DELETE = "reports.saved-report.delete"

SCHEDULE_VIEW = "reports.report-schedule.view"
SCHEDULE_CREATE = "reports.report-schedule.create"
SCHEDULE_UPDATE = "reports.report-schedule.update"
SCHEDULE_DELETE = "reports.report-schedule.delete"
SCHEDULE_OVERSEE = "reports.report-schedule.oversee"

registry.register(RUN_KEY, "Run reports from the catalog.", ALL_STAFF)
registry.register(EXPORT_KEY, "Export reports from the catalog.", EXPORTERS)

registry.register(SAVED_VIEW, "See your own and shared saved reports.", ALL_STAFF)
registry.register(SAVED_CREATE, "Save and copy reports.", ALL_STAFF)
registry.register(SAVED_UPDATE, "Change and share your own saved reports.", ALL_STAFF)
registry.register(SAVED_DELETE, "Delete your own saved reports.", ALL_STAFF)

registry.register(SCHEDULE_VIEW, "See your own report schedules.", SCHEDULERS)
registry.register(SCHEDULE_CREATE, "Schedule your own saved reports.", SCHEDULERS)
registry.register(
    SCHEDULE_UPDATE, "Change, pause and resume your own report schedules.", SCHEDULERS
)
registry.register(SCHEDULE_DELETE, "Delete your own report schedules.", SCHEDULERS)
registry.register(
    SCHEDULE_OVERSEE,
    "See and pause every report schedule of the school, and delete one its owner cannot use.",
    (SCHOOL_OWNER, "school_admin"),
)

registry.register(DASHBOARD_KEY, "See the figures on the home page.", ALL_STAFF)
# The parent-engagement report's own keys: its figures come from modules with no staff key for them.
registry.register("reports.parent-engagement.view", "View the parent-engagement report.", LEADERS)
registry.register(
    "reports.parent-engagement.export", "Export the parent-engagement report.", LEADERS
)
registry.register(QUERY_KEY, "Ask for a report in everyday words (AI-RPT-01).", ALL_STAFF)
