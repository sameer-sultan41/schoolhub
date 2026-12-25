import type { ApiSchemas } from "@schoolhub/api-client";
import type { OffsetPagination } from "@schoolhub/types";
import type { LibraryListQuery } from "@/services/shared/library";

/** A check of what is on the shelves against the catalogue, as the API returns it. */
export type StockAuditRecord = ApiSchemas["StockAudit"];
export type StockAuditStatus = ApiSchemas["StockAuditStatusEnum"];
/** A copy in one of an audit's lists. Its `status` is the copy's status now, not at the close. */
export type StockAuditCopyRecord = ApiSchemas["StockAuditCopy"];
export type StockAuditScanRecord = ApiSchemas["StockAuditScan"];

export type StockAuditQuery = LibraryListQuery & {
  status?: StockAuditStatus;
  campusId?: string;
  categoryId?: string;
};

export type StockAuditInput = Pick<StockAuditRecord, "campus_id" | "book_category_id">;

/** Not on the shelf, scanned but out of place, or on loan and so not looked for. */
export type StockAuditDifferenceKind = "missing" | "unexpected" | "on_loan";

export interface StockAuditDifferenceQuery {
  kind: StockAuditDifferenceKind;
  page?: number;
  pageSize?: number;
}

/** One page of one list, with the size of all three. */
export interface StockAuditDifferencePage {
  kind: StockAuditDifferenceKind;
  items: StockAuditCopyRecord[];
  pagination?: OffsetPagination;
  counts: Record<StockAuditDifferenceKind, number>;
}

export interface StockAuditScanResult {
  scan: StockAuditScanRecord;
  /** True when this audit had already counted the copy. */
  isRepeat: boolean;
}

/** What closing an audit does to a missing copy: nothing, or a new status. */
export type MissingCopyMark = "lost" | "withdrawn";
/** Copy id -> its mark. A copy that is not here is left as it is. */
export type MissingCopyMarks = ReadonlyMap<string, { mark: MissingCopyMark; accessionNo: string }>;

export type StockAuditCloseInput = ApiSchemas["CloseStockAudit"];
