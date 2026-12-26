/**
 * The hr-leave modules' type re-exports, behind `@/services` (re-exported by `./index`). Split
 * from `./types` so both stay under the 400-line cap.
 */

export type {
  HrAnomalies,
  HrAnomaly,
  HrAnomalyEvidence,
  HrAnomalyRule,
  HrReportFormValues,
  HrReportKind,
  HrReportProblem,
  HrReportQuery,
  HrReportRow,
  HrReportRowOf,
  HrReportRun,
  HrReportSummary,
  HrReportSummaryResult,
  InlineHrReport,
  LopRow,
  LopSummaryQuery,
} from "./modules/hr-reports";
export type { HrSettings, HrSettingsUpdate, LeaveYearBasis } from "./modules/hr-settings";
export type {
  LeaveBalanceAdjustInput,
  LeaveBalanceAdjustmentRecord,
  LeaveBalanceRecord,
  LeaveBalancesQuery,
  YearCloseResult,
} from "./modules/leave-balances";
export type {
  ApproverRoleRecord,
  LeavePolicyInput,
  LeavePolicyPageQuery,
  LeavePolicyRecord,
} from "./modules/leave-policies";
export type { LeaveAppliesTo, LeaveTypeInput, LeaveTypePageQuery } from "./modules/leave-types";
export type {
  StaffLeaveAdminDecisionInput,
  StaffLeaveApprovalRecord,
  StaffLeaveBulkItem,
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
export type {
  StaffHistoryEvent,
  StaffHistoryEventKind,
  StaffHistoryReportRow,
} from "./modules/staff-history";
export type { AssignableRole, StaffRole } from "./modules/staff-roles";
export type {
  DesignationInput,
  DesignationPageQuery,
  DesignationRecord,
} from "./modules/designations";
export type { DesignationOption } from "./modules/dashboard";
export type {
  StaffDocumentInput,
  StaffDocumentRecord,
  StaffQualificationInput,
  StaffQualificationRecord,
  StaffRecordDecision,
  StaffRecordStatus,
} from "./modules/staff-records";
