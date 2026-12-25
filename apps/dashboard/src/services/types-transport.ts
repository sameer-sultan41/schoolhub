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
  RouteStopInput,
  RouteStopRecord,
  RouteStopWarning,
} from "./modules/transport/route-stops";
export type {
  AllocateRouteInput,
  RouteInput,
  RouteRecord,
  RouteShift,
  RoutesQuery,
  RouteUncoveredReason,
} from "./modules/transport/routes";
export type {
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
} from "./modules/transport/vehicles";
