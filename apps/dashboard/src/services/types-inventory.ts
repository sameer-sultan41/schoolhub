/** The type re-exports of the inventory domains, behind `@/services` (through `./types`). */

export type { InventoryListQuery, WholeList } from "./shared/inventory";
export type {
  SupplierInput,
  SupplierQuery,
  SupplierRecord,
  SupplierStatus,
  SupplierTag,
  SupplierUpdateInput,
} from "./modules/inventory/suppliers";
export type {
  AssetCategoryInput,
  AssetCategoryNode,
  AssetCategoryRecord,
  AssetCategoryUpdateInput,
} from "./modules/inventory/asset-categories";
export type {
  ApprovalTier,
  ApproverRole,
  InventorySettings,
  InventorySettingsInput,
} from "./modules/inventory/inventory-settings";
export type {
  AssetCondition,
  AssetDisposalOutcome,
  AssetHandoverInput,
  AssetInput,
  AssetQuery,
  AssetRecord,
  AssetStatus,
  AssetUpdateInput,
} from "./modules/inventory/assets";
export type {
  AssetAssignmentQuery,
  AssetAssignmentRecord,
  AssetAssignmentStatus,
  AssetReturnCondition,
  AssetReturnInput,
} from "./modules/inventory/asset-assignments";
export type {
  AssetMaintenanceCompleteInput,
  AssetMaintenanceInput,
  AssetMaintenanceQuery,
  AssetMaintenanceRecord,
  AssetMaintenanceStatus,
  AssetMaintenanceType,
  AssetMaintenanceUpdateInput,
} from "./modules/inventory/asset-maintenance";
export type { MyAssetQuery, MyAssetRecord } from "./modules/inventory/my-assets";
export type {
  StockItemInput,
  StockItemQuery,
  StockItemRecord,
  StockItemStatus,
  StockItemUpdateInput,
  StockPurchaseQuery,
  StockPurchaseRecord,
  StockTransferTargets,
} from "./modules/inventory/stock-items";
export type {
  RecordableMovementType,
  StockMovementInput,
  StockMovementQuery,
  StockMovementRecord,
  StockMovementType,
  StockTransferInput,
  StockTransferResult,
} from "./modules/inventory/stock-movements";
export type {
  StockCatalogCampusRecord,
  StockCatalogRecord,
  StockRequestInput,
  StockRequestIssueInput,
  StockRequestItemRecord,
  StockRequestQuery,
  StockRequestRecord,
  StockRequestStatus,
} from "./modules/inventory/stock-requests";
export type {
  AdjustableStockItem,
  StockAdjustmentInput,
  StockAdjustmentKind,
  StockAdjustmentQuery,
  StockAdjustmentRecord,
  StockAdjustmentStatus,
} from "./modules/inventory/stock-adjustments";
export type {
  StockAuditInput,
  StockAuditItemRecord,
  StockAuditQuery,
  StockAuditRecord,
  StockAuditStatus,
  StockCountLine,
} from "./modules/inventory/stock-audits";
export type {
  OrderableStockItem,
  PurchaseOrderInput,
  PurchaseOrderItemType,
  PurchaseOrderLineInput,
  PurchaseOrderLineRecord,
  PurchaseOrderListRecord,
  PurchaseOrderMatch,
  PurchaseOrderQuery,
  PurchaseOrderRecord,
  PurchaseOrderStatus,
  PurchaseOrderUpdateInput,
  PurchaseReceiptQuery,
  PurchaseReceiptRecord,
  PurchaseReceiveInput,
} from "./modules/inventory/purchase-orders";
export type {
  PurchaseInvoiceInput,
  PurchaseInvoiceQuery,
  PurchaseInvoiceRecord,
  PurchaseInvoiceUpdateInput,
} from "./modules/inventory/purchase-invoices";
export type {
  InventoryReportFormValues,
  InventoryReportKind,
  InventoryReportKindFields,
  InventoryReportQuery,
  InventoryReportRowOf,
  InventoryReportRun,
  ProcurementOrderStatus,
} from "./modules/inventory/inventory-reports";
export type {
  InventoryInsightQuery,
  MaintenanceInsight,
  MaintenanceInsightRule,
  ReorderInsight,
} from "./modules/inventory/inventory-insights";
