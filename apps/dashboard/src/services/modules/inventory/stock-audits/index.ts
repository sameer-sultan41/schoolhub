import {
  cancelAudit,
  closeAudit,
  fetchAudit,
  fetchAuditItems,
  fetchAuditPage,
  saveCounts,
  startAudit,
} from "./stock-audits-service";

export const StockAuditsService = {
  fetchAuditPage,
  fetchAudit,
  fetchAuditItems,
  startAudit,
  saveCounts,
  closeAudit,
  cancelAudit,
};
export type {
  StockAuditInput,
  StockAuditItemRecord,
  StockAuditQuery,
  StockAuditRecord,
  StockAuditStatus,
  StockCountLine,
} from "./stock-audits-type";
