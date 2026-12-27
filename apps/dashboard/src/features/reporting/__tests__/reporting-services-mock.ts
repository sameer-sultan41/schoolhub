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
    savedReports: [
      "fetchSavedReportPage",
      "createSavedReport",
      "updateSavedReport",
      "copySavedReport",
      "deleteSavedReport",
      "fetchSharingRoles",
    ],
    reportSchedules: [
      "fetchSchedulePage",
      "fetchSchedule",
      "createSchedule",
      "updateSchedule",
      "deleteSchedule",
      "pauseSchedule",
      "resumeSchedule",
      "fetchRunPage",
      "fetchRecipientOptions",
    ],
    reportDeliveries: ["fetchDelivery", "fetchDeliveryDownloadUrl"],
    reportQuestions: ["askReport"],
    homeTiles: ["fetchTiles", "fetchTile"],
    jobs: ["fetchJob", "fetchFileDownloadUrl"],
  });
}
