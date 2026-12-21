import type { QueryParams } from "@schoolhub/api-client";
import type { AuthenticatedUser } from "@schoolhub/types";

import { copyMappedFields } from "@/lib/helpers";
import {
  LEAVE_YEAR_FILTER_SPAN,
  LEAVE_BALANCE_ADJUSTMENT_QUERY_FIELDS,
  LEAVE_BALANCES_FILTER_FIELDS,
  LEAVE_BALANCES_QUERY_FIELDS,
} from "./leave-balances-constant";
import type {
  LeaveBalanceAdjustmentPageQuery,
  LeaveBalancePageQuery,
  LeaveBalanceRecord,
  LeaveBalancesQuery,
  YearCloseResult,
} from "./leave-balances-type";

/** The leave-balances module's pure helpers. */

const sent = (value: unknown) => value !== undefined && value !== "";

/** HR's list query string: only the filters given are sent. */
export function toLeaveBalanceQueryParams(query: LeaveBalancePageQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(query, LEAVE_BALANCES_QUERY_FIELDS, sent, params);
  return params as QueryParams;
}

export function toAdjustmentQueryParams(query: LeaveBalanceAdjustmentPageQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(query, LEAVE_BALANCE_ADJUSTMENT_QUERY_FIELDS, sent, params);
  return params as QueryParams;
}

/** The leave years the filter offers, newest first: the year each starts in, from `currentYear`
 * back. Next year is included, since a leave year can open before it starts. */
export function recentLeaveYears(currentYear: number): number[] {
  return Array.from({ length: LEAVE_YEAR_FILTER_SPAN + 1 }, (_, index) => currentYear + 1 - index);
}

/** Whether the balance is the viewer's own: the server refuses HR adjusting their own leave. */
export function isOwnBalance(
  balance: LeaveBalanceRecord,
  user: AuthenticatedUser | undefined,
): boolean {
  return user !== undefined && balance.staff_user_id === user.id;
}

/** A finished year close job's result, read defensively: `null` when it is not that shape. */
export function toYearCloseResult(result: Record<string, unknown> | null): YearCloseResult | null {
  if (!result || typeof result.closed !== "number") return null;
  return {
    closed: result.closed,
    carried_total: typeof result.carried_total === "string" ? result.carried_total : "0",
    deferred_reason: typeof result.deferred_reason === "string" ? result.deferred_reason : null,
    failed: typeof result.failed === "number" ? result.failed : 0,
    overdrawn: Array.isArray(result.overdrawn)
      ? (result.overdrawn as YearCloseResult["overdrawn"])
      : [],
  };
}

/** My leave's query string: only the filters given are sent, `mine` as text. */
export function toLeaveBalancesQueryParams(
  query: LeaveBalancesQuery,
): Record<string, string | number | undefined> {
  const params: Record<string, unknown> = {};
  copyMappedFields(query, LEAVE_BALANCES_FILTER_FIELDS, sent, params);
  if (query.mine !== undefined) params["mine"] = String(query.mine);
  return params as Record<string, string | number | undefined>;
}

/**
 * The balances of the leave year that holds `today` (ISO dates compare as text). A staff
 * member keeps last year's rows after the year closes; before a new year's first balance opens
 * none covers today, so the newest year's rows stand in.
 */
export function currentYearBalances(
  balances: readonly LeaveBalanceRecord[],
  today: string,
): LeaveBalanceRecord[] {
  const current = balances.filter(
    (balance) => balance.period_start <= today && today <= balance.period_end,
  );
  if (current.length > 0) return current;
  const newest = balances.reduce<string | null>(
    (latest, balance) =>
      latest === null || balance.period_start > latest ? balance.period_start : latest,
    null,
  );
  return balances.filter((balance) => balance.period_start === newest);
}
