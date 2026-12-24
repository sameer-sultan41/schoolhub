import { fetchHrSettings, updateHrSettings } from "./hr-settings-service";

export const HrSettingsService = {
  fetchHrSettings,
  updateHrSettings,
};
export type { HrSettings, HrSettingsUpdate, LeaveYearBasis } from "./hr-settings-type";
