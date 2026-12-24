import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shapes (ADR-0017). */
export type StockAdjustmentRecord = ApiSchemas["StockAdjustment"];
export type StockAdjustmentStatus = ApiSchemas["StockAdjustmentStatusEnum"];
export type StockAdjustmentKind = ApiSchemas["StockAdjustmentKindEnum"];
export type StockAdjustmentInput = ApiSchemas["StockAdjustmentCreate"];

/** What the adjust dialog needs of a stock item. */
export type AdjustableStockItem = Pick<
  ApiSchemas["StockItem"],
  "id" | "name" | "unit" | "sku" | "current_quantity"
>;

/** The `GET /stock-adjustments` filters the dashboard sends. */
export interface StockAdjustmentQuery extends InventoryListQuery {
  status?: StockAdjustmentStatus;
  kind?: StockAdjustmentKind;
  campusId?: string;
  stockItemId?: string;
  stockAuditId?: string;
}
