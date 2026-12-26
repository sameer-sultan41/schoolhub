import type { ApiSchemas } from "@schoolhub/api-client";

/** One vehicle of the fleet. */
export type VehicleRecord = ApiSchemas["Vehicle"];
export type VehicleType = ApiSchemas["VehicleTypeEnum"];
export type VehicleOwnership = ApiSchemas["VehicleOwnershipEnum"];
/** Set by the server: retiring is an action, maintenance follows the service records. */
export type VehicleStatus = ApiSchemas["VehicleStatusEnum"];

/** Which of a vehicle's two documents. */
export type VehicleDocument = "registration" | "insurance";

/** One page of the fleet, narrowed by search and filters. */
export type VehiclesQuery = {
  page?: number;
  pageSize?: number;
  ordering?: string;
  search?: string;
  status?: VehicleStatus;
  vehicleType?: VehicleType;
  campusId?: string;
  insuranceExpiryLte?: string;
  fitnessExpiryLte?: string;
};

/** A create body. A null campus shares the vehicle with every campus. */
export interface VehicleInput {
  registration_no: string;
  vehicle_type: VehicleType;
  make_model: string;
  capacity: number;
  campus_id: string | null;
  ownership: VehicleOwnership;
  insurance_expiry: string | null;
  fitness_expiry: string | null;
  registration_file_id: string | null;
  insurance_file_id: string | null;
}

/** An edit body: only the fields that changed. */
export type VehicleUpdateInput = Partial<VehicleInput>;
