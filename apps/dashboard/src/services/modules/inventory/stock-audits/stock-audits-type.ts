import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shapes (ADR-0017). */
export type StockAuditRecord = ApiSchemas["StockAudit"];
export type StockAuditItemRecord = ApiSchemas["StockAuditItem"];
export type StockAuditStatus = ApiSchemas["StockAuditStatusEnum"];
export type StockAuditInput = ApiSchemas["StockAuditCreate"];
/** One line sent: a `null` count takes the line back to "not counted". */
export type StockCountLine = ApiSchemas["StockAuditCountLine"];

/** The `GET /stock-audits` filters the dashboard sends. */
export interface StockAuditQuery extends InventoryListQuery {
  status?: StockAuditStatus;
  campusId?: string;
}
