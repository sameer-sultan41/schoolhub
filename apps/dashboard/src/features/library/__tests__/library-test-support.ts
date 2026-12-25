import type { PermissionKey } from "@schoolhub/types";
import { within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import {
  categoryRecord,
  copyRecord,
  MAIN_CAMPUS_ID,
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
  "library.settings.view",
  "library.settings.update",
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
