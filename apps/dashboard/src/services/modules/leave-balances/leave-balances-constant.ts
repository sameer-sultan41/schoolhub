import type { PermissionKey } from "@schoolhub/types";

import { Regex } from "@/lib/regex";
import { isUuid } from "@/lib/helpers";
import type {
  LeaveBalanceAdjustmentPageQuery,
  LeaveBalancePageQuery,
  LeaveBalancesQuery,
} from "./leave-balances-type";

/** The leave-balances module's constants. */

/** The query-key module every balance read lives under; a leave decision, submission or
 * cancellation moves its counters. */
export const LEAVE_BALANCES_QUERY_MODULE = "leave-balances";
export const LEAVE_BALANCES_LIST_RESOURCE = "list";
/** The caller's own balances (`mine=true`), cached apart from a list of everyone's. */
export const LEAVE_BALANCES_MINE_RESOURCE = "mine";
export const LEAVE_BALANCES_DETAIL_RESOURCE = "detail";
/** HR's list, under its own resource so it never shares a cache entry with My leave's. */
export const LEAVE_BALANCES_HR_LIST_RESOURCE = "hr-list";
export const LEAVE_BALANCE_ADJUSTMENTS_RESOURCE = "adjustments";
export const LEAVE_BALANCES_ACTIONS_COLUMN_ID = "actions";
export const LEAVE_BALANCE_ADJUSTMENTS_PAGE_SIZE = 10;
/** How many leave years the year filter offers, counting back from this one. */
export const LEAVE_YEAR_FILTER_SPAN = 5;

/** The wide balance read, and the key that adjusts and closes a year: anyone else reads only
 * their own balances, so another person's is a 404 to them (hr-leave §20, "Reads"). */
export const LEAVE_BALANCE_WIDE_READ_PERMISSION: PermissionKey = "hr.leave-balance.update";

/** Column id -> `?ordering=` field (`LeaveBalanceViewSet.ordering_fields`). */
export const LEAVE_BALANCES_SORT_FIELD: Record<string, string> = { period: "period_start" };
export const LEAVE_BALANCES_SORTABLE_IDS = Object.keys(LEAVE_BALANCES_SORT_FIELD);
export const LEAVE_BALANCES_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "period", desc: true },
];
export const LEAVE_BALANCES_URL_FILTERS = {
  leaveType: { default: "", isValid: isUuid },
  year: { default: "", isValid: (value: string) => Regex.POSITIVE_INTEGER.test(value) },
};

/** My leave's read: the newest leave year first (`ordering_fields` is `period_start`, `created_at`). */
export const LEAVE_BALANCES_ORDERING = "-period_start";

/** camelCase `LeaveBalancesQuery` key -> the list's query param. */
export const LEAVE_BALANCES_FILTER_FIELDS: ReadonlyArray<
  readonly [keyof LeaveBalancesQuery, string]
> = [
  ["staffId", "staff"],
  ["leaveTypeId", "leave_type"],
  ["year", "year"],
];

/** HR's page query: a camelCase query key and the list's query param for it. */
export const LEAVE_BALANCES_QUERY_FIELDS: ReadonlyArray<
  readonly [keyof LeaveBalancePageQuery, string]
> = [
  ["page", "page"],
  ["pageSize", "page_size"],
  ["ordering", "ordering"],
  ["leaveType", "leave_type"],
  ["year", "year"],
];
export const LEAVE_BALANCE_ADJUSTMENT_QUERY_FIELDS: ReadonlyArray<
  readonly [keyof LeaveBalanceAdjustmentPageQuery, string]
> = [
  ["page", "page"],
  ["pageSize", "page_size"],
];

/** `LeaveBalanceAdjustSerializer.reason`'s length. */
export const ADJUST_REASON_MAX = 500;
export const ADJUST_ERROR_FIELDS = ["delta", "reason"] as const;
export const YEAR_CLOSE_ERROR_FIELDS = ["year_end"] as const;

/** `year_close.py::NO_NEXT_SESSION`: the next leave year has no academic session yet. */
export const YEAR_CLOSE_NO_NEXT_SESSION = "no_next_session";
