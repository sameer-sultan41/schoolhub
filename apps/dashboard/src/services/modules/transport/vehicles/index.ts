import {
  createVehicle,
  fetchActiveVehicles,
  fetchVehicleDocumentUrl,
  fetchVehiclePage,
  retireVehicle,
  updateVehicle,
} from "./vehicles-service";

export const VehiclesService = {
  fetchVehiclePage,
  fetchActiveVehicles,
  createVehicle,
  updateVehicle,
  retireVehicle,
  fetchVehicleDocumentUrl,
};
export type {
  VehicleDocument,
  VehicleInput,
  VehicleOwnership,
  VehicleRecord,
  VehiclesQuery,
  VehicleStatus,
  VehicleType,
  VehicleUpdateInput,
} from "./vehicles-type";
