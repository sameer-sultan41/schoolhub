import type { ApiSchemas } from "@schoolhub/api-client";

/** One maintenance job on a vehicle. */
export type MaintenanceRecord = ApiSchemas["VehicleMaintenance"];
export type MaintenanceType = ApiSchemas["VehicleMaintenanceTypeEnum"];
export type MaintenanceStatus = ApiSchemas["VehicleMaintenanceStatusEnum"];

/** One page of jobs, narrowed by search and filters. */
export type MaintenanceQuery = {
  page?: number;
  pageSize?: number;
  ordering?: string;
  search?: string;
  status?: MaintenanceStatus;
  maintenanceType?: MaintenanceType;
  vehicleId?: string;
  campusId?: string;
  nextDueOnLte?: string;
  performedOnGte?: string;
  performedOnLte?: string;
};

/** What an open job can change. A workshop left out stays as it is. */
export interface MaintenanceUpdateInput {
  maintenance_type: MaintenanceType;
  description: string;
  supplier_id?: string | null;
  scheduled_on: string | null;
  repeat_months: number | null;
}

/** A job never moves to another vehicle, so only a create names one. */
export interface MaintenanceCreateInput extends MaintenanceUpdateInput {
  vehicle_id: string;
}

/** `:complete`: with a cost and finance on, the payment method and tax are required, and so is
 * the category unless the settings hold a default. */
export type CompleteMaintenanceInput = ApiSchemas["CompleteMaintenance"];
