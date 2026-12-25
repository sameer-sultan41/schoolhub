import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { fetchWholeList, type WholeList } from "@/services/shared/inventory";
import type {
  AssetCategoryInput,
  AssetCategoryRecord,
  AssetCategoryUpdateInput,
} from "./asset-categories-type";

/** The asset categories API calls (`/asset-categories`), reached through
 * `Services.assetCategories.*`. There is no delete route. */

const paths = endpoints.inventory.assetCategories;

/** The whole tree as a flat list by name; `parent_id` links each category to its parent. */
export async function fetchAssetCategories(): Promise<WholeList<AssetCategoryRecord>> {
  return fetchWholeList<AssetCategoryRecord>(apiClient, paths.list, "name");
}

export async function createAssetCategory(input: AssetCategoryInput): Promise<AssetCategoryRecord> {
  const { data } = await apiClient.post<AssetCategoryRecord>(paths.list, input);
  return data;
}

/** Renames, moves or re-rates a category. */
export async function updateAssetCategory(
  id: string,
  input: AssetCategoryUpdateInput,
): Promise<AssetCategoryRecord> {
  const { data } = await apiClient.patch<AssetCategoryRecord>(paths.detail(id), input);
  return data;
}
