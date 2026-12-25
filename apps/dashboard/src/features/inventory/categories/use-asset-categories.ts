"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { ASSET_CATEGORIES_RESOURCE } from "@/services/modules/inventory/asset-categories/asset-categories-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** Every asset category: the tree and every category picker share this one read. `enabled` holds
 * it back for a viewer who may not read categories. */
export function useAssetCategories({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, ASSET_CATEGORIES_RESOURCE),
    queryFn: () => Services.assetCategories.fetchAssetCategories(),
    enabled,
  });
}
