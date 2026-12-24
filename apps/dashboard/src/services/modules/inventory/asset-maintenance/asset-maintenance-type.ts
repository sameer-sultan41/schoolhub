import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shapes (ADR-0017). */
export type AssetMaintenanceRecord = ApiSchemas["AssetMaintenance"];
export type AssetMaintenanceType = ApiSchemas["AssetMaintenanceTypeEnum"];
export type AssetMaintenanceStatus = ApiSchemas["AssetMaintenanceStatusEnum"];
export type AssetMaintenanceCompleteInput = ApiSchemas["AssetMaintenanceComplete"];

/** The fields the forms write; the rest is the server's own. */
type AssetMaintenanceWritableField =
  | "asset_id"
  | "maintenance_type"
  | "description"
  | "scheduled_on"
  | "performed_on"
  | "next_due_on"
  | "supplier_id"
  | "cost"
  | "tax_amount"
  | "expense_category_id"
  | "payment_method";

/** The server sets `performed_on` when the work is completed, and refuses it here. */
export type AssetMaintenanceInput = Omit<
  Pick<AssetMaintenanceRecord, AssetMaintenanceWritableField>,
  "performed_on"
>;
/** A record's asset cannot be changed. */
export type AssetMaintenanceUpdateInput = Omit<
  Pick<ApiSchemas["PatchedAssetMaintenance"], AssetMaintenanceWritableField>,
  "asset_id"
>;

/** `GET /asset-maintenance` filters (`AssetMaintenanceFilterSet`). */
export interface AssetMaintenanceQuery extends InventoryListQuery {
  assetId?: string;
  campusId?: string;
  supplierId?: string;
  /** `YYYY-MM-DD`, that day left out. */
  nextDueBefore?: string;
  status?: AssetMaintenanceStatus;
  maintenanceType?: AssetMaintenanceType;
}
