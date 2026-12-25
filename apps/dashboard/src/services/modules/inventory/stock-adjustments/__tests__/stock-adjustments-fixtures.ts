import type { StockItemRecord } from "@/services/modules/inventory/stock-items/stock-items-type";
import { stockItemRecord } from "@/services/modules/inventory/stock-items/__tests__/stock-items-fixtures";
import type { StockAdjustmentRecord } from "../stock-adjustments-type";

export const ADJUSTMENT_ID = "5b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
export const OTHER_ADJUSTMENT_ID = "6b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
export const ADJUSTED_ITEM_ID = "3a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d";
export const ADJUSTED_CAMPUS_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

export const CHALK_ITEM: StockItemRecord = stockItemRecord({
  id: ADJUSTED_ITEM_ID,
  name: "Chalk",
  unit: "box",
  sku: "CHK-1",
  campus_id: ADJUSTED_CAMPUS_ID,
  current_quantity: "20.00",
});

/** Another user's write-off waiting for a decision, as `GET /stock-adjustments` returns it. */
export function adjustmentRecord(
  overrides: Partial<StockAdjustmentRecord> = {},
): StockAdjustmentRecord {
  return {
    id: ADJUSTMENT_ID,
    stock_item_id: ADJUSTED_ITEM_ID,
    stock_item_name: "Chalk",
    unit: "box",
    campus_id: ADJUSTED_CAMPUS_ID,
    current_quantity: "20.00",
    kind: "write_off",
    quantity_delta: "-3.50",
    reason: "Water damage",
    status: "pending",
    requested_by: "user-2",
    decided_by: null,
    decided_at: null,
    decision_note: "",
    movement_id: null,
    stock_audit_id: null,
    created_at: "2026-12-20T09:00:00Z",
    ...overrides,
  };
}
