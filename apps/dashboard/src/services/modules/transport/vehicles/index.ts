import {
  createVehicle,
  fetchActiveVehicles,
  fetchAllVehicles,
  fetchVehicleDocumentUrl,
  fetchVehiclePage,
  retireVehicle,
  updateVehicle,
} from "./vehicles-service";

export const VehiclesService = {
  fetchVehiclePage,
  fetchActiveVehicles,
  fetchAllVehicles,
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
