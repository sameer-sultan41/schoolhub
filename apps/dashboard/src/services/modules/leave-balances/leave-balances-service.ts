import { fetchPage, MAX_PAGE_SIZE } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import { LEAVE_BALANCES_ORDERING } from "./leave-balances-constant";
import {
  toAdjustmentQueryParams,
  toLeaveBalanceQueryParams,
  toLeaveBalancesQueryParams,
} from "./leave-balances-helper";
import type {
  LeaveBalanceAdjustInput,
  LeaveBalanceAdjustmentPageQuery,
  LeaveBalanceAdjustmentRecord,
  LeaveBalancePageQuery,
  LeaveBalanceRecord,
  LeaveBalancesQuery,
} from "./leave-balances-type";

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

/** One balance: a holder of the wide read may read anyone's in scope; anyone else only their own. */
export async function fetchLeaveBalance(id: string): Promise<LeaveBalanceRecord> {
  const { data } = await apiClient.get<LeaveBalanceRecord>(endpoints.leaveBalances.detail(id));
  return data;
}

/** HR's list: every balance in the update key's scope, one page. */
export async function fetchLeaveBalancePage(
  query: LeaveBalancePageQuery,
): Promise<Page<LeaveBalanceRecord>> {
  return fetchPage<LeaveBalanceRecord>(apiClient, endpoints.leaveBalances.list, {
    query: toLeaveBalanceQueryParams(query),
  });
}

/** Adds a signed change in half days, with a reason. One's own balance is a 422. */
export async function adjustLeaveBalance(
  id: string,
  input: LeaveBalanceAdjustInput,
): Promise<LeaveBalanceRecord> {
  const { data } = await apiClient.post<LeaveBalanceRecord>(endpoints.leaveBalances.adjust(id), {
    delta: input.delta.trim(),
    reason: input.reason.trim(),
  });
  return data;
}

/** The balance's adjustments, newest first. */
export async function fetchLeaveBalanceAdjustments(
  id: string,
  query: LeaveBalanceAdjustmentPageQuery,
): Promise<Page<LeaveBalanceAdjustmentRecord>> {
  return fetchPage<LeaveBalanceAdjustmentRecord>(
    apiClient,
    endpoints.leaveBalances.adjustments(id),
    { query: toAdjustmentQueryParams(query) },
  );
}

/** Queues the close of the leave year ending on `yearEnd` (202 + job). A date that is not a
 * leave year's last day, or a year not yet ended, is a 422 on `year_end`. */
export async function startYearClose(yearEnd: string): Promise<JobAccepted> {
  const { data } = await apiClient.post<JobAccepted>(endpoints.leaveBalances.yearClose, {
    year_end: yearEnd,
  });
  return data;
}
