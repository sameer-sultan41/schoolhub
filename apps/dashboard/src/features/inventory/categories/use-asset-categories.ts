"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { ASSET_CATEGORIES_RESOURCE } from "@/services/modules/inventory/asset-categories/asset-categories-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** Every asset category: the tree and the parent picker share this one read. */
export function useAssetCategories() {
  return useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, ASSET_CATEGORIES_RESOURCE),
    queryFn: () => Services.assetCategories.fetchAssetCategories(),
  });
}
