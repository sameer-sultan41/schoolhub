import type { MissingCopyMark, StockAuditDifferenceKind, StockAuditStatus } from "@/services";

/** Message keys in the `library` namespace. Exhaustive records: a value the API gains fails to
 * compile here until it is labelled. */
export const STOCK_AUDIT_STATUS_LABEL_KEY: Readonly<Record<StockAuditStatus, string>> = {
  open: "stockAudits.status.open",
  closed: "stockAudits.status.closed",
};

export const STOCK_AUDIT_STATUS_VARIANT: Readonly<Record<StockAuditStatus, "info" | "secondary">> =
  { open: "info", closed: "secondary" };

export const DIFFERENCE_LABEL_KEY: Readonly<Record<StockAuditDifferenceKind, string>> = {
  missing: "stockAudits.differences.kinds.missing",
  unexpected: "stockAudits.differences.kinds.unexpected",
  on_loan: "stockAudits.differences.kinds.onLoan",
};

export const DIFFERENCE_HINT_KEY: Readonly<Record<StockAuditDifferenceKind, string>> = {
  missing: "stockAudits.differences.hints.missing",
  unexpected: "stockAudits.differences.hints.unexpected",
  on_loan: "stockAudits.differences.hints.onLoan",
};

export const MISSING_MARK_LABEL_KEY: Readonly<Record<MissingCopyMark, string>> = {
  lost: "stockAudits.marks.lost",
  withdrawn: "stockAudits.marks.withdrawn",
};
