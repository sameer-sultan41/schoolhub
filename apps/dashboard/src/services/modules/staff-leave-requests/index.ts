import {
  bulkApproveStaffLeave,
  cancelStaffLeave,
  createStaffLeave,
  decideStaffLeave,
  decideStaffLeaveAsAdmin,
  fetchStaffLeaveAttachmentUrl,
  fetchStaffLeavePage,
  fetchStaffLeaveRequest,
  reassignStaffLeave,
} from "./staff-leave-requests-service";

export const StaffLeaveRequestsService = {
  fetchStaffLeavePage,
  fetchStaffLeaveRequest,
  createStaffLeave,
  cancelStaffLeave,
  fetchStaffLeaveAttachmentUrl,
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
  StaffLeaveCreateInput,
  StaffLeaveDayPart,
  StaffLeaveDecision,
  StaffLeavePageQuery,
  StaffLeaveReassignInput,
  StaffLeaveRequestDetail,
  StaffLeaveRequestRecord,
  StaffLeaveStatus,
  StaffLeaveStepKind,
} from "./staff-leave-requests-type";
