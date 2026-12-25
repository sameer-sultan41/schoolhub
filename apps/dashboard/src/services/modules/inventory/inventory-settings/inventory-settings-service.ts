import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { fetchWholeList, type WholeList } from "@/services/shared/inventory";
import type {
  ApproverRole,
  InventorySettings,
  InventorySettingsInput,
} from "./inventory-settings-type";

/** The inventory settings API calls (`/inventory/settings`), reached through
 * `Services.inventorySettings.*`. */

/** The effective values, with the server's defaults applied. */
export async function fetchSettings(): Promise<InventorySettings> {
  const { data } = await apiClient.get<InventorySettings>(endpoints.inventory.settings);
  return data;
}

/** Changes the keys in `input` and leaves the rest; answers with every setting as it now stands. */
export async function updateSettings(input: InventorySettingsInput): Promise<InventorySettings> {
  const { data } = await apiClient.patch<InventorySettings>(endpoints.inventory.settings, input);
  return data;
}

/** The roles an approval tier may name: those that may approve purchase orders. */
export async function fetchApproverRoles(): Promise<WholeList<ApproverRole>> {
  return fetchWholeList<ApproverRole>(apiClient, endpoints.inventory.approverRoles, "name");
}
