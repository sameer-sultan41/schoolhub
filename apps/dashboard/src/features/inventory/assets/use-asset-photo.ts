"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services, type AssetRecord } from "@/services";
import { ASSET_PHOTOS_RESOURCE } from "@/services/modules/inventory/assets/assets-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** The link to an asset's photo; the file id is in the key, so a new photo is a new read. */
export function useAssetPhoto(record: AssetRecord | undefined) {
  const params = { assetId: record?.id ?? "", fileId: record?.photo_file_id ?? "" };
  return useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, ASSET_PHOTOS_RESOURCE, params),
    queryFn: () => Services.assets.fetchAssetPhotoUrl(params.assetId),
    enabled: params.fileId !== "",
  });
}
