import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the Approvals tests share (see `servicesMock`). */
export function approvalsServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    staffLeaveRequests: [
      "fetchStaffLeavePage",
      "fetchStaffLeaveRequest",
      "decideStaffLeave",
      "bulkApproveStaffLeave",
      "reassignStaffLeave",
      "decideStaffLeaveAsAdmin",
      "revokeStaffLeave",
    ],
    leaveBalances: ["fetchLeaveBalance"],
    staff: ["searchStaffAccounts", "fetchStaffPage", "fetchStaffById"],
  });
}
