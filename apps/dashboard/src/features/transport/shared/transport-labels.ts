import type {
  MaintenanceStatus,
  MaintenanceType,
  BulkAssignOutcome,
  BulkAssignRefusal,
  CopyRiderCheck,
  NoFeeReason,
  ReconciliationState,
  RideState,
  RouteDelayReason,
  RouteShift,
  RouteStopWarning,
  RouteUncoveredReason,
  RouteWarning,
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

export const MAINTENANCE_TYPE_KEYS: Record<MaintenanceType, string> = {
  service: "maintenanceType.service",
  repair: "maintenanceType.repair",
  inspection: "maintenanceType.inspection",
  tires: "maintenanceType.tires",
  other: "maintenanceType.other",
};

export const MAINTENANCE_STATUS_KEYS: Record<MaintenanceStatus, string> = {
  scheduled: "maintenanceStatus.scheduled",
  in_progress: "maintenanceStatus.in_progress",
  completed: "maintenanceStatus.completed",
  canceled: "maintenanceStatus.canceled",
};
export const MAINTENANCE_STATUS_BADGE: Record<
  MaintenanceStatus,
  "info" | "warning" | "success" | "secondary"
> = {
  scheduled: "info",
  in_progress: "warning",
  completed: "success",
  canceled: "secondary",
};

export const RECONCILIATION_STATE_KEYS: Record<ReconciliationState, string> = {
  no_fee_set: "reports.states.no_fee_set.label",
  over_billed: "reports.states.over_billed.label",
  no_fee_structure: "reports.states.no_fee_structure.label",
  needs_bill_now: "reports.states.needs_bill_now.label",
  not_yet_invoiced: "reports.states.not_yet_invoiced.label",
  waived: "reports.states.waived.label",
  billed: "reports.states.billed.label",
};
export const RECONCILIATION_STATE_BADGE: Record<
  ReconciliationState,
  "destructive" | "warning" | "info" | "secondary" | "success"
> = {
  no_fee_set: "destructive",
  over_billed: "destructive",
  no_fee_structure: "destructive",
  needs_bill_now: "warning",
  not_yet_invoiced: "info",
  waived: "secondary",
  billed: "success",
};
export const NO_FEE_REASON_KEYS: Record<NoFeeReason, string> = {
  noPrice: "reports.noFee.noPrice",
  noFeeHead: "reports.noFee.noFeeHead",
  passedOver: "reports.noFee.passedOver",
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

export const DELAY_REASON_KEYS: Record<RouteDelayReason, string> = {
  traffic: "delay.reasons.traffic",
  vehicle_problem: "delay.reasons.vehicle_problem",
  weather: "delay.reasons.weather",
  road_closed: "delay.reasons.road_closed",
  late_start: "delay.reasons.late_start",
  other: "delay.reasons.other",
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

export const ROUTE_WARNING_KEYS: Record<RouteWarning, string> = {
  vehicle_insurance_expired: "routeWarning.vehicle_insurance_expired",
  vehicle_fitness_expired: "routeWarning.vehicle_fitness_expired",
};

export const STOP_WARNING_KEYS: Record<RouteStopWarning, string> = {
  pickup_out_of_order: "stopWarning.pickup_out_of_order",
  drop_out_of_order: "stopWarning.drop_out_of_order",
};

export const RIDE_STATE_KEYS: Record<RideState, string> = {
  pending: "assignmentStatus.pending",
  active: "assignmentStatus.active",
  upcoming: "assignmentStatus.upcoming",
  ending: "assignmentStatus.ending",
  ended: "assignmentStatus.ended",
  rejected: "assignmentStatus.rejected",
};
export const RIDE_STATE_BADGE: Record<
  RideState,
  "success" | "warning" | "info" | "secondary" | "destructive"
> = {
  pending: "warning",
  active: "success",
  upcoming: "info",
  ending: "warning",
  ended: "secondary",
  rejected: "destructive",
};

export const BULK_OUTCOME_KEYS: Record<BulkAssignOutcome, string> = {
  assigned: "bulkOutcome.assigned",
  already_assigned: "bulkOutcome.already_assigned",
  refused: "bulkOutcome.refused",
  not_found: "bulkOutcome.not_found",
};
export const BULK_OUTCOME_BADGE: Record<
  BulkAssignOutcome,
  "success" | "secondary" | "destructive" | "warning"
> = {
  assigned: "success",
  already_assigned: "secondary",
  refused: "destructive",
  not_found: "warning",
};

/** What copying a rider to the next session would do. A `ready` one gets a checkbox, not a badge. */
export const COPY_CHECK_KEYS: Record<CopyRiderCheck["check"], string> = {
  ready: "copyCheck.ready",
  already_assigned: "copyCheck.already_assigned",
  refused: "copyCheck.refused",
};
export const COPY_CHECK_BADGE: Record<
  CopyRiderCheck["check"],
  "success" | "secondary" | "destructive"
> = { ready: "success", already_assigned: "secondary", refused: "destructive" };

export const REFUSAL_KEYS: Record<BulkAssignRefusal, string> = {
  student_not_active: "refusal.student_not_active",
  not_enrolled: "refusal.not_enrolled",
  other_campus: "refusal.other_campus",
  already_riding: "refusal.already_riding",
  current_ride_out_of_reach: "refusal.current_ride_out_of_reach",
  replaced_too_early: "refusal.replaced_too_early",
  overlaps: "refusal.overlaps",
  route_full: "refusal.route_full",
  stop_removed: "refusal.stop_removed",
};

export const PART_MONTH_KEYS: Record<TransportPartMonth, string> = {
  daily: "partMonth.daily",
  full_month: "partMonth.full_month",
};
