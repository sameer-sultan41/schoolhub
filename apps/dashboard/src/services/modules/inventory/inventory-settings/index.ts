import { fetchApproverRoles, fetchSettings, updateSettings } from "./inventory-settings-service";

export const InventorySettingsService = {
  fetchSettings,
  updateSettings,
  fetchApproverRoles,
};
export type {
  ApprovalTier,
  ApproverRole,
  InventorySettings,
  InventorySettingsInput,
} from "./inventory-settings-type";
