import type {
  AssignmentRecord,
  CopyRiderCheck,
  CopyRidersPreview,
  DriverRecord,
  MaintenanceRecord,
  RouteManifest,
  RouteRecord,
  RouteStopRecord,
  TransportReportRowOf,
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
export const SESSION_ID = "12121212-0000-4000-8000-000000000001";
export const STUDENT_ID = "34343434-0000-4000-8000-000000000001";
export const ASSIGNMENT_ID = "56565656-0000-4000-8000-000000000001";
export const FEE_HEAD_ID = "ffffffff-0000-4000-8000-000000000001";
export const MAINTENANCE_ID = "78787878-0000-4000-8000-000000000001";
export const EXPENSE_CATEGORY_ID = "ffffffff-0000-4000-8000-000000000002";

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
    rider_count: 12,
    driver_id: DRIVER_ID,
    driver_name: "Aslam Khan",
    attendant_id: null,
    attendant_name: null,
    uncovered_reasons: [],
    warnings: [],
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

/** An open-ended ride on the "Gulberg" route, from its first stop and back. */
export function assignmentRecord(overrides: Partial<AssignmentRecord> = {}): AssignmentRecord {
  return {
    id: ASSIGNMENT_ID,
    student_id: STUDENT_ID,
    student_name: "Ayesha Khan",
    admission_number: "ADM-1042",
    route_id: ROUTE_ID,
    route_name: "Gulberg",
    route_shift: "both",
    pickup_stop_id: routeStop(1, "").id,
    pickup_stop_name: "Main Market",
    pickup_time: "07:30:00",
    drop_stop_id: null,
    drop_stop_name: "Main Market",
    drop_time: "14:10:00",
    academic_session_id: SESSION_ID,
    start_date: "2026-04-01",
    end_date: null,
    status: "active",
    replaces_id: null,
    activated_at: "2026-04-01T08:00:00Z",
    decided_at: null,
    decision_note: "",
    created_by: STAFF_ID,
    ...STAMPS,
    ...overrides,
  };
}

/** A rider who can be copied to the next session. */
export function copyRiderCheck(overrides: Partial<CopyRiderCheck> = {}): CopyRiderCheck {
  return {
    student_id: STUDENT_ID,
    student_name: "Ayesha Khan",
    admission_number: "ADM-1042",
    pickup_stop_name: "Main Market",
    drop_stop_name: "Liberty",
    check: "ready",
    code: null,
    message: null,
    ...overrides,
  };
}

/** One rider to copy to a route with room. */
export function copyRidersPreview(overrides: Partial<CopyRidersPreview> = {}): CopyRidersPreview {
  return {
    start_date: "2027-04-01",
    session_start_date: "2027-04-01",
    seats_left: 28,
    unreachable_riders: 0,
    riders: [copyRiderCheck()],
    ...overrides,
  };
}

export function transportSettings(overrides: Partial<TransportSettings> = {}): TransportSettings {
  return {
    part_month: "daily",
    require_approval: false,
    fee_head_id: null,
    default_expense_category_id: null,
    billing_starts_on: null,
    ...overrides,
  };
}

/** An oil change planned for the "LEB-1234" bus, not started. */
export function maintenanceRecord(overrides: Partial<MaintenanceRecord> = {}): MaintenanceRecord {
  return {
    id: MAINTENANCE_ID,
    vehicle_id: VEHICLE_ID,
    vehicle_registration_no: "LEB-1234",
    maintenance_type: "service",
    description: "Oil change",
    supplier_id: null,
    supplier_name: null,
    scheduled_on: "2026-12-20",
    performed_on: null,
    down_from: null,
    down_until: null,
    odometer_km: null,
    cost: null,
    tax_amount: null,
    expense_category_id: null,
    payment_method: null,
    expense_id: null,
    repeat_months: null,
    next_due_on: null,
    status: "scheduled",
    ...STAMPS,
    ...overrides,
  };
}

/** One student's September, invoiced in full. */
export function reconciliationRow(
  overrides: Partial<TransportReportRowOf<"billing-reconciliation">> = {},
): TransportReportRowOf<"billing-reconciliation"> {
  return {
    kind: "billing-reconciliation",
    student_id: STUDENT_ID,
    admission_number: "ADM-1042",
    student_name: "Ayesha Khan",
    session_name: "2026-27",
    month: "2026-09-01",
    routes: "Gulberg",
    state: "billed",
    expected_amount: "3500.00",
    invoiced_amount: "3500.00",
    waived_amount: "0.00",
    unbilled_amount: "0.00",
    over_billed_amount: "0.00",
    ...overrides,
  };
}

/** Today's morning run of "Gulberg", with one rider. */
export function routeManifest(overrides: Partial<RouteManifest> = {}): RouteManifest {
  return {
    route_id: ROUTE_ID,
    route_name: "Gulberg",
    date: "2026-12-25",
    shift: "morning",
    riders: [
      {
        student_name: "Ayesha Khan",
        class_name: "Grade 4",
        section_name: "B",
        stop_name: "Main Market",
        time: "07:30:00",
        emergency_phone: "+92 300 1112223",
      },
    ],
    ...overrides,
  };
}
