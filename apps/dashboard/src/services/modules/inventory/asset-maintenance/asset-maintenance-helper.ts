import type { QueryParams } from "@schoolhub/api-client";

import { toInventoryQueryParams } from "@/services/shared/inventory";
import type { AssetMaintenanceQuery } from "./asset-maintenance-type";

/** The maintenance records' pure helpers: plain data in, plain data out. */

export function toAssetMaintenanceQueryParams(query: AssetMaintenanceQuery): QueryParams {
  return toInventoryQueryParams(query, { asset_id: query.assetId });
}
