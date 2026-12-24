import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shapes (ADR-0017). Amounts and quantities are decimal strings. */
export type PurchaseOrderRecord = ApiSchemas["PurchaseOrder"];
export type PurchaseOrderListRecord = ApiSchemas["PurchaseOrderList"];
export type PurchaseOrderLineRecord = ApiSchemas["PurchaseOrderItem"];
export type PurchaseOrderStatus = ApiSchemas["PurchaseOrderStatusEnum"];
export type PurchaseOrderItemType = ApiSchemas["PurchaseOrderItemTypeEnum"];
export type PurchaseOrderLineInput = ApiSchemas["PurchaseOrderLine"];
export type PurchaseOrderInput = ApiSchemas["PurchaseOrderCreate"];
export type PurchaseOrderUpdateInput = ApiSchemas["PatchedPurchaseOrderUpdate"];
export type PurchaseReceiptRecord = ApiSchemas["PurchaseReceipt"];
export type PurchaseReceiveInput = ApiSchemas["PurchaseReceive"];
export type PurchaseOrderMatch = ApiSchemas["OrderMatch"];

/** What an order line needs of a stock item. */
export type OrderableStockItem = Pick<ApiSchemas["StockItem"], "id" | "name" | "unit">;

/** `GET /purchase-orders` filters (`PurchaseOrderFilterSet`). */
export interface PurchaseOrderQuery extends InventoryListQuery {
  status?: PurchaseOrderStatus;
  supplierId?: string;
  campusId?: string;
}

export type PurchaseReceiptQuery = Pick<InventoryListQuery, "page" | "pageSize">;
