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
    bookCopies: ["fetchCopyPage", "createCopy", "updateCopy"],
    librarySettings: ["fetchSettings", "updateSettings"],
  });
}
