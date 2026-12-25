import type { PermissionKey } from "@schoolhub/types";

/** The library's keys, exactly as `apps/library/permissions.py` registers them. The `book` keys
 * cover titles, copies and categories alike. */
export const BOOK_KEYS = {
  view: "library.book.view",
  create: "library.book.create",
  update: "library.book.update",
  delete: "library.book.delete",
  issue: "library.book.issue",
  return: "library.book.return",
  renew: "library.book.renew",
  import: "library.book.import",
  export: "library.book.export",
} as const satisfies Record<string, PermissionKey>;

/** Without `library.member.view`, `library.issue.view` reads only the holder's own loans. */
export const LOAN_VIEW_KEY = "library.issue.view" satisfies PermissionKey;

export const MEMBER_KEYS = {
  view: "library.member.view",
  create: "library.member.create",
  update: "library.member.update",
} as const satisfies Record<string, PermissionKey>;

/** `create` also posts a fine to Fees & Finance. */
export const FINE_KEYS = {
  view: "library.fine.view",
  create: "library.fine.create",
  update: "library.fine.update",
  waive: "library.fine.waive",
} as const satisfies Record<string, PermissionKey>;

export const LIBRARY_SETTINGS_KEYS = {
  view: "library.settings.view",
  update: "library.settings.update",
} as const satisfies Record<string, PermissionKey>;

/** The AI catalogue search. */
export const CATALOGUE_QUERY_KEY = "library.catalogue.query" satisfies PermissionKey;

export const STOCK_AUDIT_KEYS = {
  view: "library.stock-audit.view",
  create: "library.stock-audit.create",
  update: "library.stock-audit.update",
} as const satisfies Record<string, PermissionKey>;

export const LIBRARY_REPORT_KEYS = {
  view: "library.report.view",
  export: "library.report.export",
} as const satisfies Record<string, PermissionKey>;

/** The overdue report shows borrowers' fines, so it has its own keys. */
export const FINE_REPORT_KEYS = {
  view: "library.fine-report.view",
  export: "library.fine-report.export",
} as const satisfies Record<string, PermissionKey>;
