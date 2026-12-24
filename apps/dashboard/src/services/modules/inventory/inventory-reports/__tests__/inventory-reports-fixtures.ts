import type { InventoryReportRowOf } from "../inventory-reports-type";

/** One row of each report as the API returns it: money and quantities as decimal strings. */

const ITEM_ID = "3f1d2c4b-5a69-4788-9a0b-1c2d3e4f5a6b";

export const ASSET_REGISTER_ROW: InventoryReportRowOf<"asset-register"> = {
  asset_tag: "AST-0007",
  name: "Projector",
  category: "Electronics",
  campus: "Main Campus",
  status: "assigned",
  condition: "good",
  holder: "Ayesha Khan",
  supplier: "",
  purchase_date: "2026-03-14",
  purchase_cost: "85000.00",
  value: "85000.00",
};

export const STOCK_VALUATION_ROW: InventoryReportRowOf<"stock-valuation"> = {
  stock_item_id: ITEM_ID,
  sku: "PAPER-A4",
  item: "A4 paper",
  campus: "Main Campus",
  unit: "ream",
  quantity: "40.00",
  average_cost: "1250.50",
  value: "50020.00",
};

export const STOCK_CONSUMPTION_ROW: InventoryReportRowOf<"stock-consumption"> = {
  department_id: "4a2e3d5c-6b7a-4899-8b1c-2d3e4f5a6b7c",
  department: "Science",
  stock_item_id: ITEM_ID,
  sku: "PAPER-A4",
  item: "A4 paper",
  campus: "Main Campus",
  unit: "ream",
  quantity: "12.00",
  value: "15006.00",
};

export const PROCUREMENT_ROW: InventoryReportRowOf<"procurement"> = {
  supplier_id: "5b3f4e6d-7c8b-49aa-9c2d-3e4f5a6b7c8d",
  supplier: "Paper World",
  status: "partially_received",
  order_count: 3,
  ordered_value: "90000.00",
  received_value: "60000.00",
  outstanding_value: "30000.00",
  received_not_billed: "15000.00",
  average_lead_days: "4.5",
};

export const PROCUREMENT_SPEND_ROW: InventoryReportRowOf<"procurement-spend"> = {
  expense_category_id: "6c4a5f7e-8d9c-4abb-8d3e-4f5a6b7c8d9e",
  expense_category: "Office supplies",
  ordered_value: "90000.00",
  received_value: "60000.00",
  billed_value: "45000.00",
};

export const AUDIT_VARIANCE_ROW: InventoryReportRowOf<"audit-variance"> = {
  stock_audit_id: "7d5b6a8f-9ead-4bcc-9e4f-5a6b7c8d9eaf",
  closed_on: "2026-12-01",
  campus: "Main Campus",
  stock_item_id: ITEM_ID,
  sku: "PAPER-A4",
  item: "A4 paper",
  expected_quantity: "42.00",
  counted_quantity: "40.00",
  variance: "-2.00",
  unit_cost: "1250.50",
  variance_value: "-2501.00",
};

export const MAINTENANCE_COST_ROW: InventoryReportRowOf<"maintenance-cost"> = {
  asset_tag: "AST-0007",
  name: "Projector",
  category: "Electronics",
  campus: "Main Campus",
  completed_work: 2,
  cost: "7000.00",
  tax: "350.00",
  days_out_of_service: "6.5",
};
