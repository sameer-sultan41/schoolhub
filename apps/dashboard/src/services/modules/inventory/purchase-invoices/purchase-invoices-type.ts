import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shapes (ADR-0017). Amounts are decimal strings. */
export type PurchaseInvoiceRecord = ApiSchemas["PurchaseInvoice"];

/** The server's own fields: the supplier follows the order, the expense follows finance. */
type PurchaseInvoiceServerField =
  | "id"
  | "po_no"
  | "supplier_id"
  | "supplier_name"
  | "expense_id"
  | "expense_status"
  | "created_by"
  | "created_at"
  | "updated_at";

export type PurchaseInvoiceInput = Omit<PurchaseInvoiceRecord, PurchaseInvoiceServerField>;
/** An invoice stays with its order. */
export type PurchaseInvoiceUpdateInput = Omit<
  ApiSchemas["PatchedPurchaseInvoice"],
  PurchaseInvoiceServerField | "purchase_order_id"
>;

/** `GET /purchase-invoices` filters the dashboard sends. */
export interface PurchaseInvoiceQuery extends InventoryListQuery {
  purchaseOrderId?: string;
}
