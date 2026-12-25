import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the Library tests share (see `servicesMock`). */
export function libraryServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    dashboard: ["fetchCampuses"],
    files: ["uploadFile"],
    bookCategories: [
      "fetchCategoryPage",
      "fetchAllCategories",
      "createCategory",
      "updateCategory",
      "deleteCategory",
    ],
    bookTitles: [
      "fetchTitlePage",
      "fetchTitle",
      "createTitle",
      "updateTitle",
      "deleteTitle",
      "triggerTitleImport",
      "triggerTitleExport",
      "fetchExportUrl",
      "mergeTitle",
      "askTitles",
    ],
    bookCopies: [
      "fetchCopyPage",
      "findCopyByCode",
      "createCopy",
      "updateCopy",
      "triggerCopyLabels",
      "fetchLabelsUrl",
    ],
    stockAudits: [
      "fetchAuditPage",
      "fetchAudit",
      "startAudit",
      "fetchDifferences",
      "scanCopy",
      "closeAudit",
    ],
    libraryReports: ["fetchReport", "exportReport", "fetchExportUrl"],
    jobs: ["fetchJob", "fetchFileDownloadUrl"],
    schoolOrganization: ["fetchClasses"],
    bookIssues: [
      "fetchBookIssuePage",
      "fetchOpenLoan",
      "issueCopy",
      "returnLoan",
      "renewLoan",
      "markLoanLost",
    ],
    libraryFines: ["fetchStaffFinePage", "assessFine", "updateFineAmount", "waiveFine", "postFine"],
    libraryMembers: ["fetchMemberPage", "findMemberByNumber", "createMember", "updateMember"],
    staff: ["searchStaffAccounts"],
    students: ["fetchStudentsPage"],
    librarySettings: ["fetchSettings", "updateSettings"],
  });
}
