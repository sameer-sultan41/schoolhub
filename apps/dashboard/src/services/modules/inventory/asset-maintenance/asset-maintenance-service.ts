import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toAssetMaintenanceQueryParams } from "./asset-maintenance-helper";
import type {
  AssetMaintenanceCompleteInput,
  AssetMaintenanceInput,
  AssetMaintenanceQuery,
  AssetMaintenanceRecord,
  AssetMaintenanceUpdateInput,
} from "./asset-maintenance-type";

/** The maintenance API calls (`/asset-maintenance`), reached through `Services.assetMaintenance.*`. */

const paths = endpoints.inventory.assetMaintenance;

export async function fetchMaintenancePage(
  query: AssetMaintenanceQuery = {},
): Promise<Page<AssetMaintenanceRecord>> {
  return fetchPage<AssetMaintenanceRecord>(apiClient, paths.list, {
    query: toAssetMaintenanceQueryParams(query),
  });
}

export async function fetchMaintenance(id: string): Promise<AssetMaintenanceRecord> {
  const { data } = await apiClient.get<AssetMaintenanceRecord>(paths.detail(id));
  return data;
}

export async function createMaintenance(
  input: AssetMaintenanceInput,
): Promise<AssetMaintenanceRecord> {
  const { data } = await apiClient.post<AssetMaintenanceRecord>(paths.list, input);
  return data;
}

export async function updateMaintenance(
  id: string,
  input: AssetMaintenanceUpdateInput,
): Promise<AssetMaintenanceRecord> {
  const { data } = await apiClient.patch<AssetMaintenanceRecord>(paths.detail(id), input);
  return data;
}

export async function startMaintenance(id: string): Promise<AssetMaintenanceRecord> {
  const { data } = await apiClient.post<AssetMaintenanceRecord>(paths.start(id));
  return data;
}

/** Finishes the work; a cost becomes an expense when the school has finance on. */
export async function completeMaintenance(
  id: string,
  input: AssetMaintenanceCompleteInput,
): Promise<AssetMaintenanceRecord> {
  const { data } = await apiClient.post<AssetMaintenanceRecord>(paths.complete(id), input);
  return data;
}

export async function cancelMaintenance(id: string): Promise<AssetMaintenanceRecord> {
  const { data } = await apiClient.post<AssetMaintenanceRecord>(paths.cancel(id));
  return data;
}

/** Sends completed work's cost to finance: the first time, or again after a refusal. */
export async function postMaintenanceExpense(id: string): Promise<AssetMaintenanceRecord> {
  const { data } = await apiClient.post<AssetMaintenanceRecord>(paths.postExpense(id));
  return data;
}
