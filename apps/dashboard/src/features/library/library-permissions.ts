import type { PermissionKey } from "@schoolhub/types";

/** The library's keys, exactly as `apps/library/permissions.py` registers them. The `book` keys
 * cover titles, copies and categories alike. */
export const BOOK_KEYS = {
  view: "library.book.view",
  create: "library.book.create",
  update: "library.book.update",
  delete: "library.book.delete",
} as const satisfies Record<string, PermissionKey>;

export const LIBRARY_SETTINGS_KEYS = {
  view: "library.settings.view",
  update: "library.settings.update",
} as const satisfies Record<string, PermissionKey>;
