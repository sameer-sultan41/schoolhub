import { ApiError } from "@schoolhub/api-client";
import { conflictMessage } from "@/lib/conflict-message";
import {
  MISSING_COPY_MARKS,
  STOCK_AUDIT_DIFFERENCES,
  STOCK_AUDIT_MARKS_MAX,
  STOCK_AUDIT_STATUSES,
} from "./stock-audits-constant";
import type { StockAuditFormValues } from "./stock-audits.schema";
import type {
  MissingCopyMark,
  MissingCopyMarks,
  StockAuditCloseInput,
  StockAuditDifferenceKind,
  StockAuditInput,
  StockAuditStatus,
} from "./stock-audits-type";

/** The stock audits' pure helpers: plain data in, plain data out. */

/** A status from the URL, or `undefined` for every status. */
export function parseStockAuditStatus(value: string): StockAuditStatus | undefined {
  return STOCK_AUDIT_STATUSES.find((status) => status === value);
}

/** A list from the URL; the missing copies for one the API does not know. */
export function parseDifferenceKind(value: string): StockAuditDifferenceKind {
  return STOCK_AUDIT_DIFFERENCES.find((kind) => kind === value) ?? "missing";
}

export function defaultStockAuditFormValues(): StockAuditFormValues {
  return { campus_id: "", book_category_id: "" };
}

/** A blank campus is the whole school, and a blank category every category. */
export function buildStockAuditInput(values: StockAuditFormValues): StockAuditInput {
  return {
    campus_id: values.campus_id || null,
    book_category_id: values.book_category_id || null,
  };
}

/** The three sizes in a differences page's `meta`, 0 for one the answer leaves out. */
export function parseDifferenceCounts(value: unknown): Record<StockAuditDifferenceKind, number> {
  const counts = (typeof value === "object" && value !== null ? value : {}) as Record<
    string,
    unknown
  >;
  const sizeOf = (kind: StockAuditDifferenceKind) => Number(counts[kind] ?? 0);
  return {
    missing: sizeOf("missing"),
    unexpected: sizeOf("unexpected"),
    on_loan: sizeOf("on_loan"),
  };
}

function markedIds(marks: MissingCopyMarks, mark: MissingCopyMark): string[] {
  return [...marks].filter(([, chosen]) => chosen.mark === mark).map(([id]) => id);
}

export function countMarks(marks: MissingCopyMarks): Record<MissingCopyMark, number> {
  return {
    lost: markedIds(marks, "lost").length,
    withdrawn: markedIds(marks, "withdrawn").length,
  };
}

/** The marks with more copies than one close takes. */
export function marksOverLimit(marks: MissingCopyMarks): MissingCopyMark[] {
  const counts = countMarks(marks);
  return MISSING_COPY_MARKS.filter((mark) => counts[mark] > STOCK_AUDIT_MARKS_MAX);
}

export function buildStockAuditClose(marks: MissingCopyMarks): StockAuditCloseInput {
  return {
    mark_lost_ids: markedIds(marks, "lost"),
    mark_withdrawn_ids: markedIds(marks, "withdrawn"),
  };
}

/** The server's own sentence for a closed or already open audit (409), and for a whole-school
 * audit the viewer may not change (403): the shared text for both codes says less. */
export function stockAuditRefusal(error: unknown): string | undefined {
  if (error instanceof ApiError && error.code === "permission_denied") return error.message;
  return conflictMessage(error);
}
