import type { PermissionKey } from "@schoolhub/types";

/** The leave-balances module's constants. */

/** The query-key module every balance read lives under; a leave decision moves its counters. */
export const LEAVE_BALANCES_QUERY_MODULE = "leave-balances";
export const LEAVE_BALANCES_DETAIL_RESOURCE = "detail";

/** The wide balance read: anyone else reads only their own balances, so another person's is a
 * 404 to them (hr-leave §20, "Reads"). */
export const LEAVE_BALANCE_WIDE_READ_PERMISSION: PermissionKey = "hr.leave-balance.update";
