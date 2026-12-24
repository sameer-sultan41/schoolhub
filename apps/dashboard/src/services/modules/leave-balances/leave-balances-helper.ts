import { copyMappedFields } from "@/lib/helpers";
import { LEAVE_BALANCES_QUERY_FIELDS } from "./leave-balances-constant";
import type { LeaveBalanceRecord, LeaveBalancesQuery } from "./leave-balances-type";

/** The leave-balances module's pure helpers. */

export function toLeaveBalancesQueryParams(
  query: LeaveBalancesQuery,
): Record<string, string | number | undefined> {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    LEAVE_BALANCES_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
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
