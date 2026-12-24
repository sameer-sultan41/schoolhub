import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the HR configuration tests share (see `servicesMock`). */
export function configServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    jobs: ["fetchJob"],
    dashboard: ["fetchCampuses", "fetchDepartments", "fetchDesignations"],
    leaveRequests: ["fetchLeaveTypes"],
    leaveTypes: ["fetchLeaveTypePage", "createLeaveType", "updateLeaveType", "deleteLeaveType"],
    leavePolicies: [
      "fetchLeavePolicyPage",
      "createLeavePolicy",
      "updateLeavePolicy",
      "fetchApproverRoles",
    ],
    leaveBalances: [
      "fetchLeaveBalancePage",
      "adjustLeaveBalance",
      "fetchLeaveBalanceAdjustments",
      "startYearClose",
    ],
    hrSettings: ["fetchHrSettings", "updateHrSettings"],
  });
}
