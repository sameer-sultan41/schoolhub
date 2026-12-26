import { createDriver, fetchActiveDrivers, fetchDriverPage, updateDriver } from "./drivers-service";

export const DriversService = {
  fetchDriverPage,
  fetchActiveDrivers,
  createDriver,
  updateDriver,
};
export type {
  DriverCreateInput,
  DriverRecord,
  DriversQuery,
  DriverUpdateInput,
  TransportActiveStatus,
  TransportRole,
} from "./drivers-type";
