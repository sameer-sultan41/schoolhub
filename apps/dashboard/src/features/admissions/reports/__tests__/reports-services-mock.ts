import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the admissions Reports tests share (see `servicesMock`). */
export function reportsServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    admissionReports: ["fetchReport", "exportReport", "fetchExportDownloadUrl"],
    admissionCampaigns: ["fetchCampaignPage"],
    jobs: ["fetchJob", "fetchFileDownloadUrl"],
    schoolOrganization: ["fetchAcademicSessions", "fetchClasses"],
    dashboard: ["fetchCampuses"],
  });
}
