"""Permission keys for reporting — docs/03-modules/reporting-analytics.md §4.

Each key is registered with the first route that reads it, so §4 lists more than this file.
"""

from core.rbac.registry import registry
from core.rbac.roles import ALL_TENANT_ROLES, PORTAL_ROLES
from core.reports.access import EXPORT_KEY, RUN_KEY

ALL_STAFF = tuple(role for role in ALL_TENANT_ROLES if role not in PORTAL_ROLES)
EXPORTERS = ("school_owner", "school_admin", "principal", "accountant", "hr_staff")

registry.register(RUN_KEY, "Run reports from the catalog.", ALL_STAFF)
registry.register(EXPORT_KEY, "Export reports from the catalog.", EXPORTERS)
