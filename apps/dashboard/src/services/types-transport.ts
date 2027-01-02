/**
 * The transport modules' type re-exports, behind `@/services` (re-exported by `./index`). Split
 * from `./types` so both stay under the 400-line cap.
 */

export type {
  AssignmentRecord,
  AssignmentsQuery,
  AssignmentStatus,
  AssignTransportInput,
  BulkAssignInput,
  BulkAssignOutcome,
  BulkAssignRefusal,
  BulkAssignResult,
  CopyRiderCheck,
  CopyRidersInput,
  CopyRidersPreview,
  CopyRidersQuery,
  RideState,
} from "./modules/transport/assignments";
export type { PortalRide } from "./modules/parent-portal";
export type {
  DriverCreateInput,
  DriverRecord,
  DriversQuery,
  DriverUpdateInput,
  TransportActiveStatus,
  TransportRole,
} from "./modules/transport/drivers";
export type {
  CompleteMaintenanceInput,
  MaintenanceCreateInput,
  MaintenanceQuery,
  MaintenanceRecord,
  MaintenanceStatus,
  MaintenanceType,
  MaintenanceUpdateInput,
} from "./modules/transport/maintenance";
export type {
  BillRidersInput,
  BillRidersResult,
  InlineTransportReport,
  NoFeeReason,
  ReconciliationState,
  RefusedRider,
  RidersToBill,
  TransportReportFields,
  TransportReportFormValues,
  TransportReportKind,
  TransportReportProblem,
  TransportReportQuery,
  TransportReportRow,
  TransportReportRowOf,
  TransportReportRun,
} from "./modules/transport/reports";
export type {
  RouteStopInput,
  RouteStopRecord,
  RouteStopUpdateInput,
  RouteStopWarning,
} from "./modules/transport/route-stops";
export type {
  AllocateRouteInput,
  RouteInput,
  RouteRecord,
  RouteShift,
  RoutesQuery,
  RouteUncoveredReason,
  DelayReported,
  ReportDelayInput,
  RouteDelayReason,
  RouteManifest,
  RouteUpdateInput,
  RouteWarning,
  TripShift,
} from "./modules/transport/routes";
export type {
  TransportExpenseCategories,
  TransportExpenseCategory,
  TransportFeeHead,
  TransportPartMonth,
  TransportSettings,
  TransportSettingsUpdate,
} from "./modules/transport/transport-settings";
export type {
  VehicleDocument,
  VehicleInput,
  VehicleOwnership,
  VehicleRecord,
  VehiclesQuery,
  VehicleStatus,
  VehicleType,
  VehicleUpdateInput,
} from "./modules/transport/vehicles";
