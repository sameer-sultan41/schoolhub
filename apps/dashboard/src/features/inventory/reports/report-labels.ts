import type { InventoryReportKind, ProcurementOrderStatus } from "@/services";

/**
 * The inventory reports' labels as message keys in the `inventory` namespace. Exhaustive records
 * (L32): a kind or a status the API gains fails to compile here until it is labelled.
 */

export const REPORT_KIND_LABEL_KEY: Readonly<Record<InventoryReportKind, string>> = {
  "asset-register": "reports.kinds.asset-register",
  "stock-valuation": "reports.kinds.stock-valuation",
  "stock-consumption": "reports.kinds.stock-consumption",
  procurement: "reports.kinds.procurement",
  "procurement-spend": "reports.kinds.procurement-spend",
  "audit-variance": "reports.kinds.audit-variance",
  "maintenance-cost": "reports.kinds.maintenance-cost",
};

export const ORDER_STATUS_LABEL_KEY: Readonly<Record<ProcurementOrderStatus, string>> = {
  draft: "reports.orderStatus.draft",
  pending_approval: "reports.orderStatus.pending_approval",
  approved: "reports.orderStatus.approved",
  ordered: "reports.orderStatus.ordered",
  partially_received: "reports.orderStatus.partially_received",
  received: "reports.orderStatus.received",
  closed_short: "reports.orderStatus.closed_short",
  canceled: "reports.orderStatus.canceled",
};

/** The API's money columns (`meta.totals`), each labelled as its column is. */
export const TOTAL_LABEL_KEY: Readonly<Record<string, string>> = {
  purchase_cost: "reports.columns.purchaseCost",
  value: "reports.columns.value",
  ordered_value: "reports.columns.orderedValue",
  received_value: "reports.columns.receivedValue",
  outstanding_value: "reports.columns.outstandingValue",
  received_not_billed: "reports.columns.receivedNotBilled",
  billed_value: "reports.columns.billedValue",
  variance_value: "reports.columns.varianceValue",
  cost: "reports.columns.cost",
  tax: "reports.columns.tax",
};
