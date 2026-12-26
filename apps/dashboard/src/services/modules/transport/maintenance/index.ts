import {
  cancelMaintenance,
  completeMaintenance,
  correctOdometer,
  createMaintenance,
  fetchMaintenanceExpenseCategories,
  fetchMaintenancePage,
  startMaintenance,
  updateMaintenance,
} from "./maintenance-service";

export const VehicleMaintenanceService = {
  fetchMaintenancePage,
  createMaintenance,
  updateMaintenance,
  startMaintenance,
  completeMaintenance,
  cancelMaintenance,
  correctOdometer,
  fetchMaintenanceExpenseCategories,
};
export type {
  CompleteMaintenanceInput,
  MaintenanceCreateInput,
  MaintenanceQuery,
  MaintenanceRecord,
  MaintenanceStatus,
  MaintenanceType,
  MaintenanceUpdateInput,
} from "./maintenance-type";
