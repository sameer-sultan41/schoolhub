"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  INVENTORY_SETTINGS_ID,
  INVENTORY_SETTINGS_RESOURCE,
} from "@/services/modules/inventory/inventory-settings/inventory-settings-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

export const settingsQueryKey = () =>
  queryKeys.detail(INVENTORY_QUERY_MODULE, INVENTORY_SETTINGS_RESOURCE, INVENTORY_SETTINGS_ID);

/** The school's inventory settings, read with `inventory.setting.view`. */
export function useInventorySettings({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: settingsQueryKey(),
    queryFn: () => Services.inventorySettings.fetchSettings(),
    enabled,
  });
}
