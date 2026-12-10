import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { LeaveBalanceRecord } from "./leave-balances-type";

/** The leave balances' API calls (`/leave-balances`), reached through `Services.leaveBalances.*`. */

/** One balance: a holder of the wide read may read anyone's in scope; anyone else only their own. */
export async function fetchLeaveBalance(id: string): Promise<LeaveBalanceRecord> {
  const { data } = await apiClient.get<LeaveBalanceRecord>(endpoints.leaveBalances.detail(id));
  return data;
}
