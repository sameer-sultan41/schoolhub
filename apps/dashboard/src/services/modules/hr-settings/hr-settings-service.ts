import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { HrSettingsRecord } from "./hr-settings-type";

/** The HR settings' API calls (`/hr-settings`), reached through `Services.hrSettings.*`. */

/** The school's effective HR settings (leave year, default chain, thresholds), read under
 * `school.settings.view`. */
export async function fetchHrSettings(): Promise<HrSettingsRecord> {
  const { data } = await apiClient.get<HrSettingsRecord>(endpoints.hrSettings.detail);
  return data;
}
