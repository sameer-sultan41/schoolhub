import {
  cancelStaffLeave,
  createStaffLeave,
  fetchStaffLeaveAttachmentUrl,
  fetchStaffLeavePage,
} from "./staff-leave-requests-service";

export const StaffLeaveRequestsService = {
  fetchStaffLeavePage,
  createStaffLeave,
  cancelStaffLeave,
  fetchStaffLeaveAttachmentUrl,
};
export type {
  StaffLeaveApprovalRecord,
  StaffLeaveCreateInput,
  StaffLeaveDayPart,
  StaffLeavePageQuery,
  StaffLeaveRequestRecord,
  StaffLeaveStatus,
  StaffLeaveStepKind,
} from "./staff-leave-requests-type";
