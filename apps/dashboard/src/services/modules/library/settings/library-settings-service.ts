import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { LibrarySettingsInput, LibrarySettingsRecord } from "./library-settings-type";

/** The library settings API calls (`/library-settings`), reached through
 * `Services.librarySettings.*`. */

/** The policy in effect, with the server's defaults applied. */
export async function fetchSettings(): Promise<LibrarySettingsRecord> {
  const { data } = await apiClient.get<LibrarySettingsRecord>(endpoints.library.settings);
  return data;
}

/** Changes the keys in `input` and leaves the rest; answers with the whole policy. */
export async function updateSettings(input: LibrarySettingsInput): Promise<LibrarySettingsRecord> {
  const { data } = await apiClient.patch<LibrarySettingsRecord>(endpoints.library.settings, input);
  return data;
}
