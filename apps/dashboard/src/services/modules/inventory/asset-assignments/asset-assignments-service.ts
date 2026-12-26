import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toAssetAssignmentQueryParams } from "./asset-assignments-helper";
import type {
  AssetAssignmentQuery,
  AssetAssignmentRecord,
  AssetReturnInput,
} from "./asset-assignments-type";

/** The custody API calls (`/asset-assignments`), reached through `Services.assetAssignments.*`. An
 * assignment is made through `Services.assets.assignAsset`. */

const paths = endpoints.inventory.assetAssignments;

export async function fetchAssignmentPage(
  query: AssetAssignmentQuery = {},
): Promise<Page<AssetAssignmentRecord>> {
  return fetchPage<AssetAssignmentRecord>(apiClient, paths.list, {
    query: toAssetAssignmentQueryParams(query),
  });
}

export async function returnAsset(
  assignmentId: string,
  input: AssetReturnInput,
): Promise<AssetAssignmentRecord> {
  const { data } = await apiClient.post<AssetAssignmentRecord>(paths.return(assignmentId), input);
  return data;
}
