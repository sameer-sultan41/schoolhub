import { fetchSettings, updateSettings } from "./library-settings-service";

export const LibrarySettingsService = {
  fetchSettings,
  updateSettings,
};
export type {
  FineFeeHeadOption,
  LibrarySettingsInput,
  LibrarySettingsRecord,
} from "./library-settings-type";
