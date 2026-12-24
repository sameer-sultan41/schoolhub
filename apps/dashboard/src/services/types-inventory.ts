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
