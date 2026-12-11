import type { LeaveBalancesQuery } from "./leave-balances-type";

/** The leave-balances module's constants. */

/** The query-key module every balance read lives under; a submission or cancellation stales it. */
export const LEAVE_BALANCES_QUERY_MODULE = "leave-balances";
export const LEAVE_BALANCES_LIST_RESOURCE = "list";
/** The caller's own balances (`mine=true`), cached apart from a list of everyone's. */
export const LEAVE_BALANCES_MINE_RESOURCE = "mine";

/** The newest leave year first (`ordering_fields` is `period_start`, `created_at`). */
export const LEAVE_BALANCES_ORDERING = "-period_start";

/** camelCase `LeaveBalancesQuery` key -> the list's query param. */
export const LEAVE_BALANCES_QUERY_FIELDS: ReadonlyArray<
  readonly [keyof LeaveBalancesQuery, string]
> = [
  ["staffId", "staff"],
  ["leaveTypeId", "leave_type"],
  ["year", "year"],
];
