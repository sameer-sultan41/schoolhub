import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the My leave tests share (see `servicesMock`). */
export function myLeaveServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    leaveRequests: ["fetchLeaveTypes"],
    leaveBalances: ["fetchLeaveBalances"],
    staffLeaveRequests: [
      "fetchStaffLeavePage",
      "createStaffLeave",
      "cancelStaffLeave",
      "fetchStaffLeaveAttachmentUrl",
    ],
    files: ["uploadFile"],
  });
}
