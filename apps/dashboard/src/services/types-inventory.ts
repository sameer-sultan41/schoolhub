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
  AssetMaintenanceQuery,
  AssetMaintenanceRecord,
  AssetMaintenanceStatus,
  AssetMaintenanceType,
} from "./modules/inventory/asset-maintenance";
