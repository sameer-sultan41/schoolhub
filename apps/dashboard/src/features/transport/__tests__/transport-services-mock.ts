import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the transport tests share (see `servicesMock`). */
export function transportServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    dashboard: ["fetchCampuses"],
    staff: ["fetchStaffPage", "fetchStaffById"],
    files: ["uploadFile"],
    transportSettings: [
      "fetchTransportSettings",
      "updateTransportSettings",
      "fetchTransportFeeHeads",
    ],
    vehicles: [
      "fetchVehiclePage",
      "fetchActiveVehicles",
      "createVehicle",
      "updateVehicle",
      "retireVehicle",
      "fetchVehicleDocumentUrl",
    ],
    drivers: ["fetchDriverPage", "fetchActiveDrivers", "createDriver", "updateDriver"],
    transportRoutes: [
      "fetchRoutePage",
      "fetchRoute",
      "createRoute",
      "updateRoute",
      "deleteRoute",
      "allocateRoute",
    ],
    routeStops: [
      "fetchRouteStops",
      "createRouteStop",
      "updateRouteStop",
      "deleteRouteStop",
      "reorderRouteStops",
    ],
  });
}
