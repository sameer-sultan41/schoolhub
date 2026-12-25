import {
  cancelMaintenance,
  completeMaintenance,
  createMaintenance,
  fetchMaintenance,
  fetchMaintenancePage,
  postMaintenanceExpense,
  startMaintenance,
  updateMaintenance,
} from "./asset-maintenance-service";

export const AssetMaintenanceService = {
  fetchMaintenancePage,
  fetchMaintenance,
  createMaintenance,
  updateMaintenance,
  startMaintenance,
  completeMaintenance,
  cancelMaintenance,
  postMaintenanceExpense,
};
export type {
  AssetMaintenanceCompleteInput,
  AssetMaintenanceInput,
  AssetMaintenanceQuery,
  AssetMaintenanceRecord,
  AssetMaintenanceStatus,
  AssetMaintenanceType,
  AssetMaintenanceUpdateInput,
} from "./asset-maintenance-type";
