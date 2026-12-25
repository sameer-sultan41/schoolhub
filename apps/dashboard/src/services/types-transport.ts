/**
 * The transport modules' type re-exports, behind `@/services` (re-exported by `./index`). Split
 * from `./types` so both stay under the 400-line cap.
 */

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
  RouteUpdateInput,
} from "./modules/transport/routes";
export type {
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
