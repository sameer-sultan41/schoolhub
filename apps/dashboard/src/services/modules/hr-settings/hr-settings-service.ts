import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { HrSettings, HrSettingsUpdate } from "./hr-settings-type";

/** The HR settings' API calls (`/hr-settings`), reached through `Services.hrSettings.*`. */

/** The effective settings, defaults applied, with `leave_year_locked`. */
export async function fetchHrSettings(): Promise<HrSettings> {
  const { data } = await apiClient.get<HrSettings>(endpoints.hrSettings.detail);
  return data;
}

/** A changed leave year without `school.settings.update` is a 403; once balances exist, a 422. */
export async function updateHrSettings(changes: HrSettingsUpdate): Promise<HrSettings> {
  const { data } = await apiClient.patch<HrSettings>(endpoints.hrSettings.detail, changes);
  return data;
}
