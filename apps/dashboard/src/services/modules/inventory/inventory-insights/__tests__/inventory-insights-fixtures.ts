import type { MaintenanceInsight, ReorderInsight } from "../inventory-insights-type";

/** The insight rows as the API returns them. */

const CAMPUS = { campus_id: "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", campus: "Main Campus" };

/** 180 used in 90 days is 2 a day: 24 in stock last 12 days, and 60 + 20 - 24 - 10 = 46. */
export function reorderInsight(overrides: Partial<ReorderInsight> = {}): ReorderInsight {
  return {
    stock_item_id: "3f1d2c4b-5a69-4788-9a0b-1c2d3e4f5a6b",
    sku: "PAPER-A4",
    name: "A4 paper",
    unit: "ream",
    ...CAMPUS,
    current_quantity: "24.00",
    reorder_level: "20.00",
    on_order: "10.00",
    net_use: "180.00",
    history_days: 90,
    insufficient_history: false,
    average_daily_use: "2.0000",
    days_until_empty: "12.0",
    suggested_quantity: 46,
    ...overrides,
  };
}

export function maintenanceInsight(
  overrides: Partial<MaintenanceInsight> = {},
): MaintenanceInsight {
  return {
    asset_id: "7a1f0c2e-6b3d-4a58-9c10-2d3e4f5a6b70",
    asset_tag: "AST-0007",
    name: "Projector",
    ...CAMPUS,
    matched_rules: ["repair_count", "repair_cost"],
    repair_count: 4,
    repair_cost: "50400.00",
    purchase_cost: "100000.00",
    repair_cost_ratio: "0.5040",
    ...overrides,
  };
}
