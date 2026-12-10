"""Permission keys for the HR & leave module: docs/03-modules/hr-leave.md §4.

Mirrors that table, plus three keys the design added and §4 now lists:

- `hr.report.summarize`: the AI report summary (AI-HRL-03). A write never borrows a read
  key, so it has its own, with the roles of `hr.report.view`.
- `hr.leave-request.manage`: HR's override (`:reassign`, `:decide-as-admin`, `:revoke`).
  `manage` is already in `core.rbac.registry.EXTRA_ACTIONS`.
- `hr.settings.update`: HR's half of `PATCH /hr-settings` (chains, escalation, coverage,
  anomaly rules). The leave year rule still needs `school.settings.update`.

"Own" scoping in §4 is not carried by role scope, which defaults to `all` (ADR-0031), so
`hr.leave-request.view` defaults to the management roles only and the requester's own list
is served by narrowing in the viewset's `get_queryset`, not by this key.
"""

from core.rbac.registry import registry
from core.rbac.roles import ALL_TENANT_ROLES, PORTAL_ROLES

# Every staff role: "all staff roles" in §4 is every tenant role but the restricted principals.
ALL_STAFF = tuple(role for role in ALL_TENANT_ROLES if role not in PORTAL_ROLES)

CONFIGURERS = ("hr_staff", "school_admin")
BALANCE_ADJUSTERS = ("hr_staff",)
REQUEST_VIEWERS = ("hr_staff", "school_admin", "principal", "vice_principal")
REQUEST_APPROVERS = ("principal", "vice_principal", "school_admin", "school_owner")
HISTORY_VIEWERS = ("hr_staff", "school_admin", "principal")
REPORT_READERS = ("hr_staff", "school_admin", "school_owner", "principal")

registry.register("hr.leave-type.create", "Create a leave type.", CONFIGURERS)
registry.register("hr.leave-type.update", "Edit a leave type.", CONFIGURERS)
registry.register("hr.leave-type.delete", "Delete a leave type.", CONFIGURERS)

registry.register(
    "hr.leave-policy.create",
    "Create a leave policy (entitlement, accrual, carry-forward, approval chain).",
    CONFIGURERS,
)
registry.register("hr.leave-policy.update", "Edit a leave policy.", CONFIGURERS)

registry.register(
    "hr.leave-balance.view",
    "View leave balances (staff are narrowed to their own).",
    ALL_STAFF,
)
registry.register(
    "hr.leave-balance.update",
    "Adjust a leave balance by hand, with a reason (never one's own).",
    BALANCE_ADJUSTERS,
)

registry.register(
    "hr.leave-request.create",
    "Submit a staff leave request (HR may file on behalf of a staff member).",
    ALL_STAFF,
)
registry.register(
    "hr.leave-request.view",
    "View every staff leave request in scope (a requester sees their own without it).",
    REQUEST_VIEWERS,
)
registry.register(
    "hr.leave-request.update",
    "Cancel a pending staff leave request (the requester's own, or HR's).",
    ALL_STAFF,
)
registry.register(
    "hr.leave-request.approve",
    "Approve or reject a step of a staff leave request (never one's own, per the chain).",
    REQUEST_APPROVERS,
)
registry.register(
    "hr.leave-request.manage",
    "HR override: reassign a step, decide as admin, revoke an approved request.",
    CONFIGURERS,
)

registry.register(
    "hr.settings.update",
    "Edit the HR settings (approval chain, escalation, coverage, anomaly rules), not the "
    "leave year.",
    CONFIGURERS,
)

registry.register("hr.staff-history.view", "View the staff history timeline.", HISTORY_VIEWERS)

registry.register("hr.report.view", "Run HR and leave reports.", REPORT_READERS)
registry.register("hr.report.export", "Export HR and leave reports.", REPORT_READERS)
registry.register(
    "hr.report.summarize", "Ask the AI gateway to summarise an HR report.", REPORT_READERS
)
