import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type { BookIssuesQuery, BookIssueStatus, ReturnCondition } from "./book-issues-type";

/** The loans' constants. Reads live under `LIBRARY_QUERY_MODULE`. */
export const LOANS_RESOURCE = "loans";

/** Each filter and its `/book-issues` query param; the paging params are the library's own. */
export const BOOK_ISSUES_QUERY_FIELDS: ReadonlyArray<readonly [keyof BookIssuesQuery, string]> = [
  ["studentId", "student_id"],
  ["memberId", "member_id"],
  ["bookCopyId", "book_copy_id"],
  ["status", "status"],
];

/** `OVERRIDE_REASON_MAX_LENGTH` in `apps/api/apps/library/circulation/serializers.py`. */
export const OVERRIDE_REASON_MAX = 500;

/** Keyed so the compiler checks each set against the generated enum. */
const LOAN_STATUS_SET: Record<BookIssueStatus, true> = {
  issued: true,
  overdue: true,
  returned: true,
  lost: true,
};
export const LOAN_STATUSES = Object.keys(LOAN_STATUS_SET) as BookIssueStatus[];
/** The statuses of a loan whose book is still out. */
export const OPEN_LOAN_STATUSES: readonly BookIssueStatus[] = ["issued", "overdue"];

const RETURN_CONDITION_SET: Record<ReturnCondition, true> = {
  good: true,
  fair: true,
  damaged: true,
};
export const RETURN_CONDITIONS = Object.keys(RETURN_CONDITION_SET) as ReturnCondition[];

/** The desk forms' fields a server error may name; any other shows beside the scan box. */
export const ISSUE_ERROR_FIELDS = ["due_on", "override_reason"] as const;
export const RETURN_ERROR_FIELDS = ["condition"] as const;

/** Column id -> `BookIssueViewSet.ordering_fields`. */
export const LOANS_SORT_FIELD: Readonly<Record<string, string>> = {
  issued_on: "issued_on",
  due_on: "due_on",
  returned_on: "returned_on",
};
export const LOANS_SORTABLE_IDS = Object.keys(LOANS_SORT_FIELD);
export const LOANS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "issued_on", desc: true },
];

export const LOANS_ACTIONS_COLUMN_ID = "actions";

/** The URL key that narrows the loans or the fines to one member, set by a link. */
export const MEMBER_URL_KEY = "member";

/** The directory's URL filters (`useDataGridUrlState`). */
export const LOANS_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) =>
      value === FILTER_ALL || LOAN_STATUSES.some((status) => status === value),
  },
  [MEMBER_URL_KEY]: { default: "", isValid: isUuid },
};
