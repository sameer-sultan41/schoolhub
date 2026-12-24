import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shapes (ADR-0017). */
export type StockMovementRecord = ApiSchemas["StockMovement"];
export type StockMovementType = StockMovementRecord["movement_type"];
export type StockMovementInput = ApiSchemas["StockMovementCreate"];
/** The two movements this form records; the others come from a purchase, a transfer or an approval. */
export type RecordableMovementType = StockMovementInput["movement_type"];
export type StockTransferInput = ApiSchemas["StockTransfer"];
export type StockTransferResult = ApiSchemas["StockTransferResult"];

/** `GET /stock-movements` filters the screens use (`StockMovementFilterSet`). */
export interface StockMovementQuery extends InventoryListQuery {
  stockItemId?: string;
}
