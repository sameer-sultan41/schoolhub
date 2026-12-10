import {
  bulkApproveStaffLeave,
  decideStaffLeave,
  decideStaffLeaveAsAdmin,
  fetchStaffLeavePage,
  fetchStaffLeaveRequest,
  reassignStaffLeave,
} from "./staff-leave-requests-service";

export const StaffLeaveRequestsService = {
  fetchStaffLeavePage,
  fetchStaffLeaveRequest,
  decideStaffLeave,
  bulkApproveStaffLeave,
  reassignStaffLeave,
  decideStaffLeaveAsAdmin,
};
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
} from "./staff-leave-requests-type";
