import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shapes (ADR-0017). */
export type InventoryStockAuditRecord = ApiSchemas["InventoryStockAudit"];
export type InventoryStockAuditItemRecord = ApiSchemas["StockAuditItem"];
export type InventoryStockAuditStatus = ApiSchemas["InventoryStockAuditStatusEnum"];
export type InventoryStockAuditInput = ApiSchemas["StockAuditCreate"];
/** One line sent: a `null` count takes the line back to "not counted". */
export type StockCountLine = ApiSchemas["StockAuditCountLine"];

/** The `GET /inventory-stock-audits` filters the dashboard sends. */
export interface InventoryStockAuditQuery extends InventoryListQuery {
  status?: InventoryStockAuditStatus;
  campusId?: string;
}
