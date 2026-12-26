import { CAMPUS_ID } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { SUPPLIER_ID } from "@/services/modules/inventory/suppliers/__tests__/suppliers-fixtures";
import type {
  PurchaseOrderLineRecord,
  PurchaseOrderListRecord,
  PurchaseOrderMatch,
  PurchaseOrderRecord,
  PurchaseReceiptRecord,
} from "../purchase-orders-type";

export const ORDER_ID = "11a0c4d2-3b5e-4f60-8a71-0b1c2d3e4f50";
export const STOCK_LINE_ID = "22b1d5e3-4c6f-4071-9b82-1c2d3e4f5061";
export const ASSET_LINE_ID = "33c2e6f4-5d70-4182-8c93-2d3e4f506172";
export const STOCK_ITEM_ID = "44d3f705-6e81-4293-9da4-3e4f50617283";
export const OTHER_STOCK_ITEM_ID = "55e40816-7f92-43a4-8eb5-4f5061728394";
export const ASSET_CATEGORY_ID = "66f51927-80a3-44b5-9fc6-506172839405";
export const EXPENSE_CATEGORY_ID = "77062a38-91b4-45c6-80d7-617283940516";
/** Somebody other than the signed-in user of `buildUser`. */
export const OTHER_USER_ID = "user-2";

/** Ten reams of paper at 450.50. */
export function stockLine(
  overrides: Partial<PurchaseOrderLineRecord> = {},
): PurchaseOrderLineRecord {
  return {
    id: STOCK_LINE_ID,
    line_no: 1,
    item_type: "stock_item",
    stock_item_id: STOCK_ITEM_ID,
    stock_item_name: "A4 paper",
    unit: "ream",
    asset_category_id: null,
    asset_category_name: null,
    description: "",
    quantity: "10.00",
    unit_price: "450.50",
    line_total: "4505.00",
    received_quantity: "0.00",
    ...overrides,
  };
}

/** Three laptops at 150,000. */
export function assetLine(
  overrides: Partial<PurchaseOrderLineRecord> = {},
): PurchaseOrderLineRecord {
  return {
    id: ASSET_LINE_ID,
    line_no: 2,
    item_type: "asset",
    stock_item_id: null,
    stock_item_name: null,
    unit: null,
    asset_category_id: ASSET_CATEGORY_ID,
    asset_category_name: "Computers",
    description: "Dell Latitude",
    quantity: "3.00",
    unit_price: "150000.00",
    line_total: "450000.00",
    received_quantity: "0.00",
    ...overrides,
  };
}

/** When the order last changed: what an action on it sends back. */
export const ORDER_VERSION = "2026-12-01T09:00:00.123456Z";
export const LATER_ORDER_VERSION = "2026-12-02T09:00:00.654321Z";

/** A draft of both kinds of line that somebody else wrote, as `GET /purchase-orders/{id}`. */
export function orderRecord(overrides: Partial<PurchaseOrderRecord> = {}): PurchaseOrderRecord {
  return {
    id: ORDER_ID,
    po_no: "PO-2026-00001",
    supplier_id: SUPPLIER_ID,
    supplier_name: "Paper World",
    campus_id: CAMPUS_ID,
    campus_name: "Main Campus",
    expense_category_id: null,
    status: "draft",
    expected_date: "2026-12-30",
    subtotal: "454505.00",
    tax_amount: "495.00",
    total_amount: "455000.00",
    notes: "",
    lines: [stockLine(), assetLine()],
    submitted_by: null,
    submitted_at: null,
    approval_tier: null,
    auto_approved: false,
    approved_by: null,
    approved_at: null,
    decision_note: "",
    order_date: null,
    ordered_at: null,
    closed_short_reason: "",
    cancel_reason: "",
    created_by: OTHER_USER_ID,
    created_at: "2026-12-01T09:00:00Z",
    updated_at: ORDER_VERSION,
    ...overrides,
  };
}

/** The order as the list returns it. */
export function orderListRecord(
  overrides: Partial<PurchaseOrderListRecord> = {},
): PurchaseOrderListRecord {
  return {
    id: ORDER_ID,
    po_no: "PO-2026-00001",
    supplier_id: SUPPLIER_ID,
    supplier_name: "Paper World",
    campus_id: CAMPUS_ID,
    campus_name: "Main Campus",
    status: "draft",
    expected_date: "2026-12-30",
    total_amount: "455000.00",
    line_count: 2,
    created_at: "2026-12-01T09:00:00Z",
    updated_at: ORDER_VERSION,
    ...overrides,
  };
}

/** Eight of the ten reams, on one delivery note. */
export function receiptRecord(
  overrides: Partial<PurchaseReceiptRecord> = {},
): PurchaseReceiptRecord {
  return {
    id: "88173b49-a2c5-46d7-91e8-728394051627",
    purchase_order_id: ORDER_ID,
    received_on: "2026-12-20",
    delivery_note_no: "DN-77",
    received_by: OTHER_USER_ID,
    created_at: "2026-12-20T09:00:00Z",
    lines: [
      {
        id: "99284c5a-b3d6-47e8-82f9-839405162738",
        purchase_order_item_id: STOCK_LINE_ID,
        line_no: 1,
        item_type: "stock_item",
        stock_item_name: "A4 paper",
        unit: "ream",
        description: "",
        quantity: "8.00",
      },
    ],
    ...overrides,
  };
}

/** Eight of ten reams received (3,604.00) and none of it billed. */
export function matchRecord(overrides: Partial<PurchaseOrderMatch> = {}): PurchaseOrderMatch {
  return {
    lines: [
      {
        line_id: STOCK_LINE_ID,
        line_no: 1,
        item_type: "stock_item",
        stock_item_name: "A4 paper",
        description: "",
        unit_price: "450.50",
        ordered_quantity: "10.00",
        received_quantity: "8.00",
        remaining_quantity: "2.00",
        received_value: "3604.00",
      },
    ],
    ordered: "4505.00",
    received: "3604.00",
    billed: "0.00",
    billed_tax: "0.00",
    received_not_billed: "3604.00",
    ...overrides,
  };
}
