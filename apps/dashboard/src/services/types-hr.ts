/**
 * The HR modules' type re-exports, behind `@/services` (re-exported by `./index`). Split from
 * `./types` so both stay under the 400-line cap.
 */

export type { HrLeaveYear, HrSettingsRecord } from "./modules/hr-settings";
export type { LeaveBalanceRecord, LeaveBalancesQuery } from "./modules/leave-balances";
export type {
  StaffLeaveApprovalRecord,
  StaffLeaveCreateInput,
  StaffLeaveDayPart,
  StaffLeavePageQuery,
  StaffLeaveRequestRecord,
  StaffLeaveStatus,
  StaffLeaveStepKind,
} from "./modules/staff-leave-requests";
