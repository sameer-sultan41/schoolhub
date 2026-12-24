import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shapes (ADR-0017). */
export type AssetMaintenanceRecord = ApiSchemas["AssetMaintenance"];
export type AssetMaintenanceType = ApiSchemas["AssetMaintenanceTypeEnum"];
export type AssetMaintenanceStatus = ApiSchemas["AssetMaintenanceStatusEnum"];

/** The `GET /asset-maintenance` filters the dashboard sends. */
export interface AssetMaintenanceQuery extends InventoryListQuery {
  assetId?: string;
}
