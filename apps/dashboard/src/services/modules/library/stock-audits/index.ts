import {
  closeAudit,
  fetchAudit,
  fetchAuditPage,
  fetchDifferences,
  scanCopy,
  startAudit,
} from "./stock-audits-service";

export const StockAuditsService = {
  fetchAuditPage,
  fetchAudit,
  startAudit,
  fetchDifferences,
  scanCopy,
  closeAudit,
};
export type {
  MissingCopyMark,
  MissingCopyMarks,
  StockAuditCloseInput,
  StockAuditCopyRecord,
  StockAuditDifferenceKind,
  StockAuditDifferencePage,
  StockAuditDifferenceQuery,
  StockAuditInput,
  StockAuditQuery,
  StockAuditRecord,
  StockAuditScanRecord,
  StockAuditScanResult,
  StockAuditStatus,
} from "./stock-audits-type";
