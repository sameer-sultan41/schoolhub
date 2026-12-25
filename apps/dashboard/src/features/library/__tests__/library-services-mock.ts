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
    bookTitles: ["fetchTitlePage", "fetchTitle", "createTitle", "updateTitle", "deleteTitle"],
    bookCopies: ["fetchCopyPage", "findCopyByCode", "createCopy", "updateCopy"],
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
