import type { PermissionKey } from "@schoolhub/types";
import { within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import {
  categoryRecord,
  copyRecord,
  fineRecord,
  loanRecord,
  MAIN_CAMPUS_ID,
  memberRecord,
  titleRecord,
  urduCategory,
} from "@/services/modules/library/__tests__/library-fixtures";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";
import { buildUser } from "@/test-utils";

/** What the Library screen tests share. Each test file mocks `@/services` itself. */

/** The librarian's library keys (`role_grants` in `apps/library/permissions.py`). */
export const LIBRARIAN_KEYS: PermissionKey[] = [
  "library.book.view",
  "library.book.create",
  "library.book.update",
  "library.book.delete",
  "library.book.import",
  "library.book.export",
  "library.book.issue",
  "library.book.return",
  "library.book.renew",
  "library.member.view",
  "library.member.create",
  "library.member.update",
  "library.issue.view",
  "library.fine.view",
  "library.fine.create",
  "library.fine.update",
  "library.settings.view",
  "library.settings.update",
];

/** The principal's library keys for fines, and the fees key the statement needs. */
export const PRINCIPAL_FINE_KEYS: PermissionKey[] = [
  "library.book.view",
  "library.issue.view",
  "library.fine.view",
  "library.fine.waive",
  "fees.invoice.view",
];

export function asUser(...keys: PermissionKey[]) {
  mocked(Services.auth.fetchCurrentUser).mockResolvedValue(buildUser(keys));
}

/** Two categories, one title with one copy, and one campus. */
export function stubLibraryReads() {
  const categories = [categoryRecord(), urduCategory()];
  mocked(Services.bookCategories.fetchAllCategories).mockResolvedValue(categories);
  mocked(Services.bookCategories.fetchCategoryPage).mockResolvedValue(numberedPage(categories));
  mocked(Services.bookTitles.fetchTitlePage).mockResolvedValue(numberedPage([titleRecord()]));
  mocked(Services.bookTitles.fetchTitle).mockResolvedValue(titleRecord());
  mocked(Services.bookCopies.fetchCopyPage).mockResolvedValue(numberedPage([copyRecord()]));
  mocked(Services.dashboard.fetchCampuses).mockResolvedValue([
    { id: MAIN_CAMPUS_ID, name: "Main Campus" },
  ]);
}

/** One member with one open loan of the one copy, and one priced fine. */
export function stubCirculationReads() {
  mocked(Services.libraryMembers.fetchMemberPage).mockResolvedValue(numberedPage([memberRecord()]));
  mocked(Services.libraryMembers.findMemberByNumber).mockResolvedValue(memberRecord());
  mocked(Services.bookCopies.findCopyByCode).mockResolvedValue(copyRecord());
  mocked(Services.bookIssues.fetchBookIssuePage).mockResolvedValue(numberedPage([loanRecord()]));
  mocked(Services.bookIssues.fetchOpenLoan).mockResolvedValue(loanRecord());
  mocked(Services.libraryFines.fetchStaffFinePage).mockResolvedValue(numberedPage([fineRecord()]));
}

type User = ReturnType<typeof userEvent.setup>;

/** Clears the field `label` in `dialog`, then types `value` (nothing for `""`). */
export async function fill(user: User, dialog: HTMLElement, label: string, value: string) {
  const input = within(dialog).getByLabelText(label);
  await user.clear(input);
  if (value) await user.type(input, value);
}

export async function save(user: User, dialog: HTMLElement) {
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
}
