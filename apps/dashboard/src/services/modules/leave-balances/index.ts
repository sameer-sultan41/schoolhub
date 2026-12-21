import {
  adjustLeaveBalance,
  fetchLeaveBalance,
  fetchLeaveBalanceAdjustments,
  fetchLeaveBalancePage,
  fetchLeaveBalances,
  startYearClose,
} from "./leave-balances-service";

export const LeaveBalancesService = {
  fetchLeaveBalances,
  fetchLeaveBalance,
  fetchLeaveBalancePage,
  adjustLeaveBalance,
  fetchLeaveBalanceAdjustments,
  startYearClose,
};
export type {
  LeaveBalanceAdjustInput,
  LeaveBalanceAdjustmentRecord,
  LeaveBalancePageQuery,
  LeaveBalanceRecord,
  LeaveBalancesQuery,
  YearCloseResult,
} from "./leave-balances-type";
