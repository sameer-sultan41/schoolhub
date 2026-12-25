import { MAX_PAGE_SIZE } from "@schoolhub/api-client";
import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type {
  MissingCopyMark,
  StockAuditDifferenceKind,
  StockAuditQuery,
  StockAuditStatus,
} from "./stock-audits-type";

/** The stock audits' constants. Reads live under `LIBRARY_QUERY_MODULE`. */
export const STOCK_AUDITS_RESOURCE = "stock-audits";
export const STOCK_AUDIT_DIFFERENCES_RESOURCE = "stock-audit-differences";

/** The mutation key of an audit's scans. */
export const STOCK_AUDIT_SCAN_RESOURCE = "stock-audit-scan";

/** The longest code the scan takes: a barcode's length. */
export const STOCK_AUDIT_CODE_MAX = 100;
/** The most copies one close may mark with each status (`CloseStockAuditSerializer`). */
export const STOCK_AUDIT_MARKS_MAX = 200;
/** The most pages of missing copies one check before a close reads, repeats included. */
export const STOCK_AUDIT_CHECK_PAGES_MAX = 20;
/** The times that check starts, when the lists change while it reads them. */
export const STOCK_AUDIT_CHECK_TRIES_MAX = 3;
export const STOCK_AUDIT_CHECK_PAGE_SIZE = MAX_PAGE_SIZE;
/** The scans of this visit that stay on screen. */
export const STOCK_AUDIT_RECENT_SCANS = 8;

export const STOCK_AUDIT_QUERY_FIELDS: ReadonlyArray<readonly [keyof StockAuditQuery, string]> = [
  ["status", "status"],
  ["campusId", "campus_id"],
  ["categoryId", "category_id"],
];

/** Column id -> `StockAuditViewSet.ordering_fields`. */
export const STOCK_AUDITS_SORT_FIELD: Readonly<Record<string, string>> = {
  started_at: "started_at",
  closed_at: "closed_at",
  status: "status",
};
export const STOCK_AUDITS_SORTABLE_IDS = Object.keys(STOCK_AUDITS_SORT_FIELD);
export const STOCK_AUDITS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "started_at", desc: true },
];
/** The table has no row actions; `usePagedList` still names their column. */
export const STOCK_AUDITS_ACTIONS_COLUMN_ID = "actions";

const STATUS_SET: Record<StockAuditStatus, true> = { open: true, closed: true };
export const STOCK_AUDIT_STATUSES = Object.keys(STATUS_SET) as StockAuditStatus[];

/** The list's URL filters (`useDataGridUrlState`). */
export const STOCK_AUDITS_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) => value === FILTER_ALL || Object.hasOwn(STATUS_SET, value),
  },
  campus: { default: "", isValid: isUuid },
  category: { default: "", isValid: isUuid },
};

const DIFFERENCE_SET: Record<StockAuditDifferenceKind, true> = {
  missing: true,
  unexpected: true,
  on_loan: true,
};
export const STOCK_AUDIT_DIFFERENCES = Object.keys(DIFFERENCE_SET) as StockAuditDifferenceKind[];

/** An audit's own URL filters: which list is shown. */
export const STOCK_AUDIT_URL_FILTERS = {
  list: {
    default: "missing",
    isValid: (value: string) => Object.hasOwn(DIFFERENCE_SET, value),
  },
};
/** The lists are always in the API's order, by accession number. */
export const STOCK_AUDIT_NO_IDS: readonly string[] = [];
export const STOCK_AUDIT_NO_SORTING: { id: string; desc: boolean }[] = [];

export const MISSING_COPY_MARKS: readonly MissingCopyMark[] = ["lost", "withdrawn"];

/** The form's fields a server error may name; any other is the form's message. */
export const STOCK_AUDIT_ERROR_FIELDS = ["campus_id", "book_category_id"] as const;
/** The API's field a refused scan names. */
export const STOCK_AUDIT_CODE_FIELD = "code";
