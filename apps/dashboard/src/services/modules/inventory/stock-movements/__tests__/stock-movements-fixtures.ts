import { CAMPUS_ID, STAFF_ID } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { STOCK_ITEM_ID } from "@/services/modules/inventory/stock-items/__tests__/stock-items-fixtures";
import type { StockMovementRecord } from "../stock-movements-type";

/** Five reams issued to a teacher, as `GET /stock-movements` returns it. */
export function movementRecord(overrides: Partial<StockMovementRecord> = {}): StockMovementRecord {
  return {
    id: "d07c6c8e-2b9d-4abe-9c76-8d9eafb0c1d6",
    stock_item_id: STOCK_ITEM_ID,
    stock_item_name: "A4 paper",
    unit: "ream",
    campus_id: CAMPUS_ID,
    movement_type: "issue_out",
    quantity: "5.00",
    quantity_delta: "-5.00",
    unit_cost: "900.00",
    average_cost_after: "900.00",
    balance_after: "35.50",
    transfer_id: null,
    issued_to_staff_id: STAFF_ID,
    issued_to_staff_name: "Ayesha Khan",
    purchase_order_item_id: null,
    reference: "Exam week",
    reason: "",
    is_opening: false,
    moved_at: "2026-12-05T09:00:00Z",
    created_by: null,
    ...overrides,
  };
}
