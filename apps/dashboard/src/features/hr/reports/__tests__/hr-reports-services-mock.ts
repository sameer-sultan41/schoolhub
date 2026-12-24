import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the HR report tests share (see `servicesMock`). */
export function hrReportsServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    dashboard: ["fetchCampuses", "fetchDepartments", "fetchDesignations"],
    leaveRequests: ["fetchLeaveTypes"],
    staff: ["fetchStaffPage", "fetchStaffById"],
    hrReports: [
      "runHrReport",
      "exportHrReport",
      "summarizeHrReport",
      "fetchLopSummary",
      "fetchHrAnomalies",
    ],
    jobs: ["fetchJob", "fetchFileDownloadUrl"],
  });
}
