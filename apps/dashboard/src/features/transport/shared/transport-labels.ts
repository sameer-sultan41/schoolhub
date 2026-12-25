import type {
  RouteShift,
  RouteStopWarning,
  RouteUncoveredReason,
  TransportActiveStatus,
  TransportPartMonth,
  TransportRole,
  VehicleOwnership,
  VehicleStatus,
  VehicleType,
} from "@/services";

/** Each enum's message keys under `transport`, exhaustive over the generated enum (L32). */

export const VEHICLE_TYPE_KEYS: Record<VehicleType, string> = {
  bus: "vehicleType.bus",
  van: "vehicleType.van",
  coaster: "vehicleType.coaster",
  car: "vehicleType.car",
  other: "vehicleType.other",
};

export const VEHICLE_OWNERSHIP_KEYS: Record<VehicleOwnership, string> = {
  owned: "ownership.owned",
  leased: "ownership.leased",
  contracted: "ownership.contracted",
};

export const VEHICLE_STATUS_KEYS: Record<VehicleStatus, string> = {
  active: "vehicleStatus.active",
  in_maintenance: "vehicleStatus.in_maintenance",
  retired: "vehicleStatus.retired",
};
export const VEHICLE_STATUS_BADGE: Record<VehicleStatus, "success" | "warning" | "secondary"> = {
  active: "success",
  in_maintenance: "warning",
  retired: "secondary",
};

export const TRANSPORT_ROLE_KEYS: Record<TransportRole, string> = {
  driver: "role.driver",
  conductor: "role.conductor",
  attendant: "role.attendant",
};

export const ACTIVE_STATUS_KEYS: Record<TransportActiveStatus, string> = {
  active: "activeStatus.active",
  inactive: "activeStatus.inactive",
};
export const ACTIVE_STATUS_BADGE: Record<TransportActiveStatus, "success" | "secondary"> = {
  active: "success",
  inactive: "secondary",
};

export const ROUTE_SHIFT_KEYS: Record<RouteShift, string> = {
  morning: "shift.morning",
  afternoon: "shift.afternoon",
  both: "shift.both",
};

export const UNCOVERED_REASON_KEYS: Record<RouteUncoveredReason, string> = {
  no_vehicle: "uncovered.no_vehicle",
  vehicle_in_maintenance: "uncovered.vehicle_in_maintenance",
  vehicle_retired: "uncovered.vehicle_retired",
  no_driver: "uncovered.no_driver",
  driver_wrong_role: "uncovered.driver_wrong_role",
  driver_inactive: "uncovered.driver_inactive",
  driver_staff_exited: "uncovered.driver_staff_exited",
  driver_license_expired: "uncovered.driver_license_expired",
  driver_on_leave: "uncovered.driver_on_leave",
  driver_unavailable: "uncovered.driver_unavailable",
};

export const STOP_WARNING_KEYS: Record<RouteStopWarning, string> = {
  pickup_out_of_order: "stopWarning.pickup_out_of_order",
  drop_out_of_order: "stopWarning.drop_out_of_order",
};

export const PART_MONTH_KEYS: Record<TransportPartMonth, string> = {
  daily: "partMonth.daily",
  full_month: "partMonth.full_month",
};
