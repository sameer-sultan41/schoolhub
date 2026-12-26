import { fetchPage, type ApiSchemas } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import { toAssetQueryParams } from "./assets-helper";
import type {
  AssetDisposalOutcome,
  AssetHandoverInput,
  AssetInput,
  AssetQuery,
  AssetRecord,
  AssetUpdateInput,
} from "./assets-type";

/** The asset register API calls (`/assets`), reached through `Services.assets.*`. */

const paths = endpoints.inventory.assets;

export async function fetchAssetPage(query: AssetQuery = {}): Promise<Page<AssetRecord>> {
  return fetchPage<AssetRecord>(apiClient, paths.list, { query: toAssetQueryParams(query) });
}

export async function fetchAsset(id: string): Promise<AssetRecord> {
  const { data } = await apiClient.get<AssetRecord>(paths.detail(id));
  return data;
}

/** A short-lived link to the photo; the generic files routes refuse this purpose. */
export async function fetchAssetPhotoUrl(id: string): Promise<string> {
  const { data } = await apiClient.get<ApiSchemas["AttachmentDownload"]>(paths.photo(id));
  return data.download_url;
}

export async function createAsset(input: AssetInput): Promise<AssetRecord> {
  const { data } = await apiClient.post<AssetRecord>(paths.list, input);
  return data;
}

export async function updateAsset(id: string, input: AssetUpdateInput): Promise<AssetRecord> {
  const { data } = await apiClient.patch<AssetRecord>(paths.detail(id), input);
  return data;
}

export async function assignAsset(id: string, input: AssetHandoverInput): Promise<void> {
  await apiClient.post(paths.assign(id), input);
}

/** All of the assets or, on any refusal, none. */
export async function bulkAssignAssets(
  assetIds: readonly string[],
  input: AssetHandoverInput,
): Promise<void> {
  await apiClient.post(paths.bulkAssign, { ...input, asset_ids: assetIds });
}

export async function disposeAsset(
  id: string,
  outcome: AssetDisposalOutcome,
  reason: string,
): Promise<void> {
  await apiClient.post(paths.dispose(id), { outcome, reason });
}

/** Brings a lost asset back to the store. */
export async function recoverAsset(id: string, reason: string): Promise<void> {
  await apiClient.post(paths.recover(id), { reason });
}

export async function triggerAssetImport(file: File): Promise<{ jobId: string }> {
  const body = new FormData();
  body.append("file", file);
  const { data } = await apiClient.post<JobAccepted>(paths.import, body);
  return { jobId: data.job_id };
}

export async function triggerLabelPrint(assetIds: readonly string[]): Promise<{ jobId: string }> {
  const { data } = await apiClient.post<JobAccepted>(paths.printLabels, { asset_ids: assetIds });
  return { jobId: data.job_id };
}

/** The finished sheet's link, for the user who printed it. */
export async function fetchLabelSheetUrl(jobId: string): Promise<string> {
  const { data } = await apiClient.get<ApiSchemas["AttachmentDownload"]>(paths.labelFile(jobId));
  return data.download_url;
}
