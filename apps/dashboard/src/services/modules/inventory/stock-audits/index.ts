import {
  cancelAudit,
  closeAudit,
  fetchAudit,
  fetchAuditItems,
  fetchAuditPage,
  saveCounts,
  startAudit,
} from "./stock-audits-service";

export const InventoryStockAuditsService = {
  fetchAuditPage,
  fetchAudit,
  fetchAuditItems,
  startAudit,
  saveCounts,
  closeAudit,
  cancelAudit,
};
export type {
  InventoryStockAuditInput,
  InventoryStockAuditItemRecord,
  InventoryStockAuditQuery,
  InventoryStockAuditRecord,
  InventoryStockAuditStatus,
  StockCountLine,
} from "./stock-audits-type";
