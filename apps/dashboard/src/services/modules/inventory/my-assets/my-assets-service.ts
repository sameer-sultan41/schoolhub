import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toInventoryQueryParams } from "@/services/shared/inventory";
import type { MyAssetQuery, MyAssetRecord } from "./my-assets-type";

/** The signed-in staff member's own assets (`/my-assets`), reached through `Services.myAssets.*`. */

const paths = endpoints.inventory.myAssets;

export async function fetchMyAssetPage(query: MyAssetQuery = {}): Promise<Page<MyAssetRecord>> {
  return fetchPage<MyAssetRecord>(apiClient, paths.list, { query: toInventoryQueryParams(query) });
}

/** Opens a repair of an asset the caller holds, which takes it out of service. */
export async function reportFault(assetId: string, description: string): Promise<MyAssetRecord> {
  const { data } = await apiClient.post<MyAssetRecord>(paths.reportFault(assetId), { description });
  return data;
}
