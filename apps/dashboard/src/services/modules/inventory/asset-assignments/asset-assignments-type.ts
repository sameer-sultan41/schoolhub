import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shapes (ADR-0017). */
export type AssetAssignmentRecord = ApiSchemas["AssetAssignment"];
export type AssetAssignmentStatus = ApiSchemas["AssetAssignmentStatusEnum"];
export type AssetReturnCondition = ApiSchemas["AssetReturnConditionEnum"];
export type AssetReturnInput = ApiSchemas["AssetReturn"];

/** The `GET /asset-assignments` filters the dashboard sends. */
export interface AssetAssignmentQuery extends InventoryListQuery {
  assetId?: string;
  status?: AssetAssignmentStatus;
}
