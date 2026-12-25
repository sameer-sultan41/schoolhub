import type {
  StockAuditCopyRecord,
  StockAuditDifferenceKind,
  StockAuditDifferencePage,
  StockAuditRecord,
  StockAuditScanRecord,
} from "../stock-audits/stock-audits-type";
import { COPY_ID, FICTION_ID, MAIN_CAMPUS_ID, TITLE_ID } from "./library-fixtures";

/** Stock audits as the API returns them, for the service and screen tests. */

export const AUDIT_ID = "99999999-9999-4999-8999-999999999999";
export const SECOND_COPY_ID = "44444444-4444-4444-8444-444444444445";
const LIBRARIAN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

/** The API's own sentences (`apps/api/apps/library/stock_audits/`). */
export const UNKNOWN_CODE = "No copy has this barcode or accession number.";
export const AUDIT_CLOSED = "This stock audit is closed. Reload to see its result.";
export const WHOLE_SCHOOL_ONLY =
  "Only someone with access to every campus can change a whole-school audit.";
export const ALREADY_OPEN =
  "A stock audit of this campus and category is already open. Continue that one.";
export const NO_LONGER_MISSING =
  "No longer missing: ACC-000001. Leave them out and close the audit again.";

/** An open audit: the API gives it no summary. */
export function stockAuditRecord(overrides: Partial<StockAuditRecord> = {}): StockAuditRecord {
  return {
    id: AUDIT_ID,
    campus_id: MAIN_CAMPUS_ID,
    campus_name: "Main Campus",
    book_category_id: FICTION_ID,
    book_category_name: "Fiction",
    status: "open",
    started_at: "2026-12-20T08:00:00Z",
    started_by_id: LIBRARIAN_ID,
    closed_at: null,
    closed_by_id: null,
    summary: null,
    created_at: "2026-12-20T08:00:00Z",
    updated_at: "2026-12-20T08:00:00Z",
    ...overrides,
  };
}

export function closedAuditRecord(overrides: Partial<StockAuditRecord> = {}): StockAuditRecord {
  return stockAuditRecord({
    status: "closed",
    closed_at: "2026-12-21T09:00:00Z",
    closed_by_id: LIBRARIAN_ID,
    summary: {
      expected: 40,
      scanned: 37,
      missing: 2,
      unexpected: 1,
      on_loan: 3,
      marked_lost: 1,
      marked_withdrawn: 0,
    },
    ...overrides,
  });
}

export function auditCopy(overrides: Partial<StockAuditCopyRecord> = {}): StockAuditCopyRecord {
  return {
    id: COPY_ID,
    accession_no: "ACC-000001",
    barcode: "LIB-1",
    book_title_id: TITLE_ID,
    book_title: "Pride and Prejudice",
    book_category_name: "Fiction",
    campus_id: MAIN_CAMPUS_ID,
    campus_name: "Main Campus",
    shelf_location: "A3",
    status: "available",
    ...overrides,
  };
}

export const secondCopy = () =>
  auditCopy({ id: SECOND_COPY_ID, accession_no: "ACC-000002", book_title: "Emma" });

export function differencesPage(
  kind: StockAuditDifferenceKind,
  items: StockAuditCopyRecord[],
  counts: Partial<StockAuditDifferencePage["counts"]> = {},
): StockAuditDifferencePage {
  return {
    kind,
    items,
    pagination: { page: 1, page_size: 10, total_count: items.length, total_pages: 1 },
    counts: { missing: 0, unexpected: 0, on_loan: 0, [kind]: items.length, ...counts },
  };
}

export function scanRecord(overrides: Partial<StockAuditScanRecord> = {}): StockAuditScanRecord {
  return {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    book_copy_id: COPY_ID,
    accession_no: "ACC-000001",
    book_title: "Pride and Prejudice",
    scanned_at: "2026-12-20T09:00:00Z",
    ...overrides,
  };
}
