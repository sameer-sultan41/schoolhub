import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the announcements tests share (see `servicesMock`). */
export function announcementsServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    announcements: [
      "listAnnouncements",
      "fetchAnnouncement",
      "createAnnouncement",
      "updateAnnouncement",
      "deleteAnnouncement",
      "publishAnnouncement",
    ],
    dashboard: ["fetchCampuses"],
    schoolOrganization: ["fetchClasses", "fetchSections", "fetchActiveSections"],
  });
}
