import {
  adjustLeaveBalance,
  fetchLeaveBalance,
  fetchLeaveBalanceAdjustments,
  fetchLeaveBalancePage,
  startYearClose,
} from "./leave-balances-service";

export const LeaveBalancesService = {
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
  YearCloseResult,
} from "./leave-balances-type";
