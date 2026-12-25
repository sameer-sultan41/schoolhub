import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shapes (ADR-0017). */
export type StockItemRecord = ApiSchemas["StockItem"];
export type StockItemStatus = NonNullable<StockItemRecord["status"]>;
export type StockPurchaseRecord = ApiSchemas["PurchaseHistory"];

/** The server's own fields: the balance and the average cost change only through movements. */
type StockItemServerField = "id" | "current_quantity" | "unit_cost" | "created_at" | "updated_at";
type StockItemCreateOnlyField = "campus_id" | "opening_quantity" | "opening_unit_cost";

/** A new item is active; its status moves only through `setStockItemStatus`. */
export type StockItemInput = Omit<StockItemRecord, StockItemServerField | "status">;
export type StockItemUpdateInput = Omit<
  ApiSchemas["PatchedStockItem"],
  StockItemServerField | StockItemCreateOnlyField | "status"
>;

/** `GET /stock-items` filters (`StockItemFilterSet`). */
export interface StockItemQuery extends InventoryListQuery {
  status?: StockItemStatus;
  categoryId?: string;
  campusId?: string;
  belowReorder?: boolean;
}

/** One page of an item's purchases. */
export interface StockPurchaseQuery {
  page?: number;
  pageSize?: number;
}

/** The items a transfer may go to. `isTruncated` means the search was cut short and one may be
 * missing, which the screen has to say. */
export interface StockTransferTargets {
  items: StockItemRecord[];
  isTruncated: boolean;
}
