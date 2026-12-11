/**
 * The hr-leave modules' type re-exports, behind `@/services` (re-exported by `./index`). Split
 * from `./types` so both stay under the 400-line cap.
 */

export type { LeaveBalanceRecord } from "./modules/leave-balances";
export type {
  StaffLeaveAdminDecisionInput,
  StaffLeaveApprovalRecord,
  StaffLeaveBulkOutcome,
  StaffLeaveBulkOutcomeRecord,
  StaffLeaveCoverageRisk,
  StaffLeaveDecision,
  StaffLeavePageQuery,
  StaffLeaveReassignInput,
  StaffLeaveRequestDetail,
  StaffLeaveRequestRecord,
  StaffLeaveStatus,
} from "./modules/staff-leave-requests";
