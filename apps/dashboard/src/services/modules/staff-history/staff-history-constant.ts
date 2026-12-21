import type { PermissionKey } from "@schoolhub/types";

/** The staff-history module's constants. */

/** The query-key module and resource a staff member's timeline lives under. */
export const STAFF_HISTORY_QUERY_MODULE = "staff-history";
export const STAFF_HISTORY_RESOURCE = "timeline";

/** Reading a staff member's history needs both keys (`hr-leave.md` §16). */
export const STAFF_HISTORY_PERMISSIONS: readonly PermissionKey[] = [
  "hr.staff-history.view",
  "staff.staff.view",
];
