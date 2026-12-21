/**
 * The hr-leave modules' type re-exports, behind `@/services` (re-exported by `./index`). Split
 * from `./types` so both stay under the 400-line cap.
 */

export type { HrSettings, HrSettingsUpdate, LeaveYearBasis } from "./modules/hr-settings";
export type {
  LeaveBalanceAdjustInput,
  LeaveBalanceAdjustmentRecord,
  LeaveBalancePageQuery,
  LeaveBalanceRecord,
  LeaveBalancesQuery,
  YearCloseResult,
} from "./modules/leave-balances";
export type {
  ApproverRoleRecord,
  ChainStep,
  ChainStepFormValue,
  LeavePolicyInput,
  LeavePolicyPageQuery,
  LeavePolicyRecord,
} from "./modules/leave-policies";
export type { LeaveAppliesTo, LeaveTypeInput, LeaveTypePageQuery } from "./modules/leave-types";
export type {
  StaffLeaveAdminDecisionInput,
  StaffLeaveApprovalRecord,
  StaffLeaveBulkOutcome,
  StaffLeaveBulkOutcomeRecord,
  StaffLeaveCoverageRisk,
  StaffLeaveCreateInput,
  StaffLeaveDayPart,
  StaffLeaveDecision,
  StaffLeavePageQuery,
  StaffLeaveReassignInput,
  StaffLeaveRequestDetail,
  StaffLeaveRequestRecord,
  StaffLeaveStatus,
  StaffLeaveStepKind,
} from "./modules/staff-leave-requests";
