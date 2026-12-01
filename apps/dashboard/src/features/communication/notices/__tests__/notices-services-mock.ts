import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the staff notices tests share (see `servicesMock`). */
export function noticesServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    notices: [
      "listNotices",
      "fetchNotice",
      "createNotice",
      "updateNotice",
      "submitNotice",
      "publishNotice",
      "returnNoticeToDraft",
      "downloadNotice",
    ],
    schoolOrganization: ["fetchClasses", "fetchSections"],
  });
}
