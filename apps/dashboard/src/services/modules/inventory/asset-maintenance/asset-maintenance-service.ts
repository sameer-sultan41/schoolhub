import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toAssetMaintenanceQueryParams } from "./asset-maintenance-helper";
import type { AssetMaintenanceQuery, AssetMaintenanceRecord } from "./asset-maintenance-type";

/** The maintenance API calls (`/asset-maintenance`), reached through `Services.assetMaintenance.*`. */

const paths = endpoints.inventory.assetMaintenance;

export async function fetchMaintenancePage(
  query: AssetMaintenanceQuery = {},
): Promise<Page<AssetMaintenanceRecord>> {
  return fetchPage<AssetMaintenanceRecord>(apiClient, paths.list, {
    query: toAssetMaintenanceQueryParams(query),
  });
}
