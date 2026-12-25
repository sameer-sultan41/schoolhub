import {
  CAMPUS_ID,
  OTHER_CAMPUS_ID,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import type { StockItemRecord, StockPurchaseRecord } from "../stock-items-type";

export const STOCK_ITEM_ID = "e18d7d9f-3cae-4bcf-8d87-9eafb0c1d2e7";
export const OTHER_STOCK_ITEM_ID = "f29e8ea0-4dbf-4cd0-9e98-afb0c1d2e3f8";
export const TARGET_ITEM_ID = "03af9fb1-5ec0-4de1-8fa9-b0c1d2e3f409";

/** Paper with stock above its reorder level, as `GET /stock-items` returns it. */
export function stockItemRecord(overrides: Partial<StockItemRecord> = {}): StockItemRecord {
  return {
    id: STOCK_ITEM_ID,
    name: "A4 paper",
    sku: "PAP-A4",
    asset_category_id: null,
    unit: "ream",
    campus_id: CAMPUS_ID,
    storage_location: "Shelf 2",
    reorder_level: "10.00",
    current_quantity: "40.50",
    unit_cost: "900.00",
    status: "active",
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

/** The same SKU and unit on the other campus. */
export function targetItemRecord(overrides: Partial<StockItemRecord> = {}): StockItemRecord {
  return stockItemRecord({
    id: TARGET_ITEM_ID,
    campus_id: OTHER_CAMPUS_ID,
    current_quantity: "3.00",
    ...overrides,
  });
}

/** One delivery, as `GET /stock-items/{id}/purchase-history` returns it. */
export function purchaseRecord(overrides: Partial<StockPurchaseRecord> = {}): StockPurchaseRecord {
  return {
    id: "14b0a0c2-6fd1-4ef2-90ba-c1d2e3f4051a",
    received_on: "2026-11-20",
    supplier_id: "3f0c1b2a-5d4e-4f60-8a71-9b2c3d4e5f60",
    supplier_name: "Paper World",
    quantity: "20.00",
    unit_price: "880.00",
    purchase_order_id: "25c1b1d3-70e2-4f03-a1cb-d2e3f405162b",
    po_no: "PO-2026-0007",
    ...overrides,
  };
}
