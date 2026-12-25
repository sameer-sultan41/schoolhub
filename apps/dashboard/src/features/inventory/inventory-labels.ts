import type {
  AssetAssignmentStatus,
  AssetCondition,
  AssetMaintenanceStatus,
  AssetMaintenanceType,
  AssetStatus,
  ExpenseStatus,
  StockAdjustmentKind,
  StockAdjustmentStatus,
  InventoryStockAuditStatus,
  StockItemStatus,
  StockMovementType,
  StockRequestStatus,
  PurchaseOrderStatus,
  SupplierStatus,
  SupplierTag,
} from "@/services";

/** The inventory enums' message keys (under `inventory`) and badge variants. */

export const SUPPLIER_STATUS_LABEL_KEY: Readonly<Record<SupplierStatus, string>> = {
  active: "status.supplier.active",
  inactive: "status.supplier.inactive",
};

export const SUPPLIER_STATUS_VARIANT: Readonly<Record<SupplierStatus, "success" | "secondary">> = {
  active: "success",
  inactive: "secondary",
};

export const SUPPLIER_TAG_LABEL_KEY: Readonly<Record<SupplierTag, string>> = {
  stationery: "supplierTag.stationery",
  furniture: "supplierTag.furniture",
  electronics: "supplierTag.electronics",
  books: "supplierTag.books",
  vehicle_workshop: "supplierTag.vehicle_workshop",
  maintenance: "supplierTag.maintenance",
  other: "supplierTag.other",
};

export const ASSET_STATUS_LABEL_KEY: Readonly<Record<AssetStatus, string>> = {
  in_store: "status.asset.in_store",
  assigned: "status.asset.assigned",
  under_maintenance: "status.asset.under_maintenance",
  disposed: "status.asset.disposed",
  lost: "status.asset.lost",
};

export const ASSET_STATUS_VARIANT: Readonly<
  Record<AssetStatus, "success" | "info" | "warning" | "secondary" | "destructive">
> = {
  in_store: "success",
  assigned: "info",
  under_maintenance: "warning",
  disposed: "secondary",
  lost: "destructive",
};

export const ASSET_CONDITION_LABEL_KEY: Readonly<Record<AssetCondition, string>> = {
  new: "condition.new",
  good: "condition.good",
  fair: "condition.fair",
  poor: "condition.poor",
  broken: "condition.broken",
};

export const ASSIGNMENT_STATUS_LABEL_KEY: Readonly<Record<AssetAssignmentStatus, string>> = {
  active: "status.assignment.active",
  returned: "status.assignment.returned",
};

export const ASSIGNMENT_STATUS_VARIANT: Readonly<
  Record<AssetAssignmentStatus, "info" | "secondary">
> = {
  active: "info",
  returned: "secondary",
};

export const MAINTENANCE_TYPE_LABEL_KEY: Readonly<Record<AssetMaintenanceType, string>> = {
  repair: "maintenanceType.repair",
  service: "maintenanceType.service",
  inspection: "maintenanceType.inspection",
  calibration: "maintenanceType.calibration",
};

export const MAINTENANCE_STATUS_LABEL_KEY: Readonly<Record<AssetMaintenanceStatus, string>> = {
  scheduled: "status.maintenance.scheduled",
  in_progress: "status.maintenance.in_progress",
  completed: "status.maintenance.completed",
  canceled: "status.maintenance.canceled",
};

export const MAINTENANCE_STATUS_VARIANT: Readonly<
  Record<AssetMaintenanceStatus, "info" | "warning" | "success" | "secondary">
> = {
  scheduled: "info",
  in_progress: "warning",
  completed: "success",
  canceled: "secondary",
};

/** What finance has done with the cost of the work, in the words of whoever sent it. */
export const MAINTENANCE_EXPENSE_LABEL_KEY: Readonly<Record<ExpenseStatus, string>> = {
  draft: "maintenance.expense.label.draft",
  submitted: "maintenance.expense.label.submitted",
  approved: "maintenance.expense.label.approved",
  paid: "maintenance.expense.label.paid",
  rejected: "maintenance.expense.label.rejected",
  reversed: "maintenance.expense.label.reversed",
};

export const MAINTENANCE_EXPENSE_MEANING_KEY: Readonly<Record<ExpenseStatus, string>> = {
  draft: "maintenance.expense.meaning.draft",
  submitted: "maintenance.expense.meaning.submitted",
  approved: "maintenance.expense.meaning.approved",
  paid: "maintenance.expense.meaning.paid",
  rejected: "maintenance.expense.meaning.rejected",
  reversed: "maintenance.expense.meaning.reversed",
};

export const STOCK_ITEM_STATUS_LABEL_KEY: Readonly<Record<StockItemStatus, string>> = {
  active: "stock.status.active",
  inactive: "stock.status.inactive",
};

export const STOCK_ITEM_STATUS_VARIANT: Readonly<Record<StockItemStatus, "success" | "secondary">> =
  {
    active: "success",
    inactive: "secondary",
  };

export const STOCK_MOVEMENT_TYPE_LABEL_KEY: Readonly<Record<StockMovementType, string>> = {
  purchase_in: "stock.movementType.purchase_in",
  issue_out: "stock.movementType.issue_out",
  return_in: "stock.movementType.return_in",
  adjustment: "stock.movementType.adjustment",
  transfer_in: "stock.movementType.transfer_in",
  transfer_out: "stock.movementType.transfer_out",
  write_off: "stock.movementType.write_off",
};

/** What the id in a movement's reference names, where the type alone tells. */
export const STOCK_MOVEMENT_SOURCE_LABEL_KEY: Readonly<Partial<Record<StockMovementType, string>>> =
  {
    purchase_in: "stock.ledger.source.delivery",
    issue_out: "stock.ledger.source.request",
  };

export const STOCK_REQUEST_STATUS_LABEL_KEY: Readonly<Record<StockRequestStatus, string>> = {
  submitted: "stockRequests.status.submitted",
  approved: "stockRequests.status.approved",
  rejected: "stockRequests.status.rejected",
  partially_issued: "stockRequests.status.partially_issued",
  issued: "stockRequests.status.issued",
  canceled: "stockRequests.status.canceled",
};

export const STOCK_REQUEST_STATUS_VARIANT: Readonly<
  Record<StockRequestStatus, "info" | "warning" | "success" | "destructive" | "secondary">
> = {
  submitted: "warning",
  approved: "info",
  rejected: "destructive",
  partially_issued: "info",
  issued: "success",
  canceled: "secondary",
};

export const ADJUSTMENT_STATUS_LABEL_KEY: Readonly<Record<StockAdjustmentStatus, string>> = {
  pending: "stockAdjustments.status.pending",
  approved: "stockAdjustments.status.approved",
  rejected: "stockAdjustments.status.rejected",
};

export const ADJUSTMENT_STATUS_VARIANT: Readonly<
  Record<StockAdjustmentStatus, "warning" | "success" | "destructive">
> = {
  pending: "warning",
  approved: "success",
  rejected: "destructive",
};

export const ADJUSTMENT_KIND_LABEL_KEY: Readonly<Record<StockAdjustmentKind, string>> = {
  adjustment: "stockAdjustments.kind.adjustment",
  write_off: "stockAdjustments.kind.write_off",
};

export const STOCK_AUDIT_STATUS_LABEL_KEY: Readonly<Record<InventoryStockAuditStatus, string>> = {
  counting: "stockAudits.status.counting",
  closed: "stockAudits.status.closed",
  canceled: "stockAudits.status.canceled",
};

export const STOCK_AUDIT_STATUS_VARIANT: Readonly<
  Record<InventoryStockAuditStatus, "warning" | "success" | "secondary">
> = {
  counting: "warning",
  closed: "success",
  canceled: "secondary",
};

export const PURCHASE_ORDER_STATUS_LABEL_KEY: Readonly<Record<PurchaseOrderStatus, string>> = {
  draft: "purchaseOrders.status.draft",
  pending_approval: "purchaseOrders.status.pending_approval",
  approved: "purchaseOrders.status.approved",
  ordered: "purchaseOrders.status.ordered",
  partially_received: "purchaseOrders.status.partially_received",
  received: "purchaseOrders.status.received",
  closed_short: "purchaseOrders.status.closed_short",
  canceled: "purchaseOrders.status.canceled",
};

export const PURCHASE_ORDER_STATUS_VARIANT: Readonly<
  Record<PurchaseOrderStatus, "secondary" | "warning" | "primary" | "info" | "success">
> = {
  draft: "secondary",
  pending_approval: "warning",
  approved: "primary",
  ordered: "info",
  partially_received: "info",
  received: "success",
  closed_short: "secondary",
  canceled: "secondary",
};
