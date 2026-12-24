import { fetchPage, MAX_PAGE_SIZE } from "@schoolhub/api-client";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { LEAVE_BALANCES_ORDERING } from "./leave-balances-constant";
import { toLeaveBalancesQueryParams } from "./leave-balances-helper";
import type { LeaveBalanceRecord, LeaveBalancesQuery } from "./leave-balances-type";

/** The leave balances' API calls (`/leave-balances`), reached through `Services.leaveBalances.*`. */

/**
 * The balances the caller may read, newest leave year first, as one `MAX_PAGE_SIZE` page: a
 * staff member has one row per type and year. Anyone without `hr.leave-balance.update` gets
 * only their own staff record's rows.
 */
export async function fetchLeaveBalances(
  query: LeaveBalancesQuery = {},
): Promise<LeaveBalanceRecord[]> {
  const { items } = await fetchPage<LeaveBalanceRecord>(apiClient, endpoints.leaveBalances.list, {
    query: {
      ...toLeaveBalancesQueryParams(query),
      ordering: LEAVE_BALANCES_ORDERING,
      page_size: MAX_PAGE_SIZE,
    },
  });
  return items;
}
