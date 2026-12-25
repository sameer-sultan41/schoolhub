import type { BookIssuesQuery } from "./book-issues-type";

/** The book issues module's constants. */

/** The query-key module every book issues read lives under; a write invalidates it. */
export const BOOK_ISSUES_QUERY_MODULE = "book-issues";

/** camelCase `BookIssuesQuery` key -> the `/book-issues` query param. */
export const BOOK_ISSUES_QUERY_FIELDS: ReadonlyArray<readonly [keyof BookIssuesQuery, string]> = [
  ["studentId", "student_id"],
  ["status", "status"],
  ["ordering", "ordering"],
  ["page", "page"],
  ["pageSize", "page_size"],
];
