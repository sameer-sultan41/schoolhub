import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the reporting tests share (see `servicesMock`). */
export function reportingServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    schoolSettings: ["fetchSchoolSettings"],
    reportCatalog: [
      "fetchReports",
      "fetchReport",
      "fetchFilterOptions",
      "fetchFilterOption",
      "runReport",
      "exportReport",
      "fetchExportDownloadUrl",
    ],
    jobs: ["fetchJob", "fetchFileDownloadUrl"],
  });
}
