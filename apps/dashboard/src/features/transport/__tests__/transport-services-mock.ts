import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the transport tests share (see `servicesMock`). */
export function transportServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    dashboard: ["fetchCampuses"],
    staff: ["fetchStaffPage", "fetchStaffById"],
    files: ["uploadFile"],
    students: ["fetchStudentsPage"],
    schoolOrganization: ["fetchAcademicSessions", "fetchClasses", "fetchSections"],
    transportAssignments: [
      "fetchAssignmentPage",
      "assignTransport",
      "bulkAssignTransport",
      "endAssignment",
      "approveAssignment",
      "rejectAssignment",
      "deleteAssignment",
    ],
    transportSettings: [
      "fetchTransportSettings",
      "updateTransportSettings",
      "fetchTransportFeeHeads",
      "fetchSettingsExpenseCategories",
    ],
    vehicles: [
      "fetchVehiclePage",
      "fetchActiveVehicles",
      "fetchAllVehicles",
      "createVehicle",
      "updateVehicle",
      "retireVehicle",
      "fetchVehicleDocumentUrl",
    ],
    vehicleMaintenance: [
      "fetchMaintenancePage",
      "createMaintenance",
      "updateMaintenance",
      "startMaintenance",
      "completeMaintenance",
      "cancelMaintenance",
      "correctOdometer",
      "fetchMaintenanceExpenseCategories",
    ],
    transportReports: [
      "runTransportReport",
      "exportTransportReport",
      "fetchTransportReportDownloadUrl",
    ],
    jobs: ["fetchJob", "fetchFileDownloadUrl"],
    suppliers: ["fetchActiveSuppliers"],
    drivers: ["fetchDriverPage", "fetchActiveDrivers", "createDriver", "updateDriver"],
    transportRoutes: [
      "fetchRoutePage",
      "fetchActiveRoutes",
      "fetchRoute",
      "createRoute",
      "updateRoute",
      "deleteRoute",
      "allocateRoute",
      "fetchManifest",
      "downloadManifest",
      "reportDelay",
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
