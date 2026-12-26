import type {
  DriverRecord,
  RouteRecord,
  RouteStopRecord,
  TransportSettings,
  VehicleRecord,
} from "@/services";

/** Transport records as the API returns them; a test overrides what it is about. */

export const CAMPUS_ID = "aaaaaaaa-0000-4000-8000-000000000001";
export const ACTIVE_CAMPUS_ID = "aaaaaaaa-0000-4000-8000-000000000002";
export const CLOSED_CAMPUS_ID = "aaaaaaaa-0000-4000-8000-000000000003";
export const VEHICLE_ID = "bbbbbbbb-0000-4000-8000-000000000001";
export const OTHER_VEHICLE_ID = "bbbbbbbb-0000-4000-8000-000000000002";
export const DRIVER_ID = "cccccccc-0000-4000-8000-000000000001";
export const ATTENDANT_ID = "cccccccc-0000-4000-8000-000000000002";
export const STAFF_ID = "dddddddd-0000-4000-8000-000000000001";
export const ROUTE_ID = "eeeeeeee-0000-4000-8000-000000000001";
export const FEE_HEAD_ID = "ffffffff-0000-4000-8000-000000000001";

const STAMPS = { created_at: "2026-12-01T08:00:00Z", updated_at: "2026-12-01T08:00:00Z" };

export function vehicleRecord(overrides: Partial<VehicleRecord> = {}): VehicleRecord {
  return {
    id: VEHICLE_ID,
    registration_no: "LEB-1234",
    vehicle_type: "bus",
    make_model: "Hino AK",
    capacity: 40,
    campus_id: CAMPUS_ID,
    ownership: "owned",
    insurance_expiry: null,
    fitness_expiry: null,
    registration_file_id: null,
    insurance_file_id: null,
    gps_device_id: "",
    status: "active",
    ...STAMPS,
    ...overrides,
  };
}

export function driverRecord(overrides: Partial<DriverRecord> = {}): DriverRecord {
  return {
    id: DRIVER_ID,
    staff_id: STAFF_ID,
    staff_name: "Aslam Khan",
    employee_number: "EMP-0007",
    campus_id: CAMPUS_ID,
    transport_role: "driver",
    license_no: "LHR-778",
    license_type: "HTV",
    license_expiry: "2099-01-31",
    verification_date: null,
    status: "active",
    ...STAMPS,
    ...overrides,
  };
}

/** An allocated route that can run today. */
export function routeRecord(overrides: Partial<RouteRecord> = {}): RouteRecord {
  return {
    id: ROUTE_ID,
    name: "Gulberg",
    code: "R-1",
    campus_id: CAMPUS_ID,
    shift: "both",
    default_fee_amount: "3500.00",
    status: "active",
    vehicle_id: VEHICLE_ID,
    vehicle_registration_no: "LEB-1234",
    vehicle_capacity: 40,
    driver_id: DRIVER_ID,
    driver_name: "Aslam Khan",
    attendant_id: null,
    attendant_name: null,
    rider_count: 12,
    uncovered_reasons: [],
    ...STAMPS,
    ...overrides,
  };
}

/** The route's stop number `sequence`, with an id to match. */
export function routeStop(
  sequence: number,
  name: string,
  overrides: Partial<RouteStopRecord> = {},
): RouteStopRecord {
  return {
    id: `99999999-0000-4000-8000-00000000000${String(sequence)}`,
    route_id: ROUTE_ID,
    name,
    sequence,
    pickup_time: "07:30:00",
    drop_time: "14:10:00",
    latitude: null,
    longitude: null,
    fee_amount: null,
    warnings: [],
    ...STAMPS,
    ...overrides,
  };
}

export function transportSettings(overrides: Partial<TransportSettings> = {}): TransportSettings {
  return {
    part_month: "daily",
    require_approval: false,
    fee_head_id: null,
    billing_starts_on: null,
    default_expense_category_id: null,
    ...overrides,
  };
}
