import type {
  InventoryStockAuditItemRecord,
  InventoryStockAuditRecord,
} from "../stock-audits-type";

export const AUDIT_ID = "7c1d2e3f-5a6b-4c7d-8e8f-0a1b2c3d4e5f";
export const AUDIT_CAMPUS_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
export const COUNTED_ITEM_ID = "3a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d";
export const UNCOUNTED_ITEM_ID = "4a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d";

/** An open count, as `GET /inventory-stock-audits` returns it. */
export function auditRecord(
  overrides: Partial<InventoryStockAuditRecord> = {},
): InventoryStockAuditRecord {
  return {
    id: AUDIT_ID,
    campus_id: AUDIT_CAMPUS_ID,
    campus_name: "Main Campus",
    asset_category_id: null,
    asset_category_name: null,
    status: "counting",
    started_at: "2026-12-20T09:00:00Z",
    closed_at: null,
    closed_by: null,
    item_count: 2,
    counted_count: 1,
    variance_count: 1,
    created_at: "2026-12-20T09:00:00Z",
    ...overrides,
  };
}

/** A line nobody has counted: the API keeps its expected quantity to itself. */
export function auditItem(
  overrides: Partial<InventoryStockAuditItemRecord> = {},
): InventoryStockAuditItemRecord {
  return {
    stock_item_id: UNCOUNTED_ITEM_ID,
    stock_item_name: "Marker",
    unit: "piece",
    sku: "MRK-1",
    expected_quantity: null,
    counted_quantity: null,
    variance: null,
    counted_at: null,
    note: "",
    ...overrides,
  };
}

export function countedItem(
  overrides: Partial<InventoryStockAuditItemRecord> = {},
): InventoryStockAuditItemRecord {
  return auditItem({
    stock_item_id: COUNTED_ITEM_ID,
    stock_item_name: "Chalk",
    unit: "box",
    sku: "CHK-1",
    expected_quantity: "20.00",
    counted_quantity: "18.00",
    variance: "-2.00",
    counted_at: "2026-12-20T10:00:00Z",
    ...overrides,
  });
}
