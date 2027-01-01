import type { ApiSchemas } from "@schoolhub/api-client";
import { ORG_IDS, uuid } from "@/data/factories";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export type VehicleRecord = Mutable<ApiSchemas["Vehicle"]>;
export type DriverRecord = Mutable<ApiSchemas["Driver"]>;
export type RouteRecord = Mutable<ApiSchemas["Route"]>;
export type RouteStopRecord = Mutable<ApiSchemas["RouteStop"]>;
export type ManifestRow = ApiSchemas["ManifestRow"];

/** The transport services' own sentences, copied verbatim (L5). */
export const TRANSPORT_MESSAGES = {
  duplicateRegistration: "Another vehicle in the fleet already has this registration number.",
  retiredIsFinal: "A retired vehicle cannot be changed.",
  duplicateDriver: "This staff member already has a transport record.",
  sharedRecord: "Only a role covering every campus can change a record shared by all campuses.",
  vehicleNotActive: "Only an active vehicle can run a route.",
  driverRole: "Only someone registered as a driver can drive a route.",
  samePerson: "The attendant and the driver must be two people.",
  inactiveRoute: "An inactive route is not running.",
  wrongStopList: "List every stop of this route exactly once.",
} as const;

type Unavailable = "inactive" | "license_expired" | "on_leave";

/** Why a driver or attendant cannot run a route today, as `:allocate` says it. */
export const UNAVAILABLE_MESSAGES: Record<Unavailable, string> = {
  inactive: "This transport record is inactive.",
  license_expired: "This driver's licence has expired.",
  on_leave: "This staff member is on leave today.",
};

const STAMPS = { created_at: "2026-12-01T08:00:00Z", updated_at: "2026-12-01T08:00:00Z" };

export function buildVehicle(overrides: Partial<VehicleRecord> = {}): VehicleRecord {
  return {
    id: uuid(),
    registration_no: "LEB-1234",
    vehicle_type: "bus",
    make_model: "Hino AK",
    capacity: 40,
    campus_id: ORG_IDS.mainCampus,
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

export function buildDriver(overrides: Partial<DriverRecord> = {}): DriverRecord {
  return {
    id: uuid(),
    staff_id: uuid(),
    staff_name: "Aslam Khan",
    employee_number: "EMP-0007",
    campus_id: ORG_IDS.mainCampus,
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

/** A route with nothing allocated. */
export function buildRoute(overrides: Partial<RouteRecord> = {}): RouteRecord {
  return {
    id: uuid(),
    name: "Gulberg",
    code: "R-1",
    campus_id: ORG_IDS.mainCampus,
    shift: "both",
    default_fee_amount: "3500.00",
    status: "active",
    vehicle_id: null,
    vehicle_registration_no: null,
    vehicle_capacity: null,
    rider_count: 0,
    driver_id: null,
    driver_name: null,
    attendant_id: null,
    attendant_name: null,
    uncovered_reasons: ["no_vehicle", "no_driver"],
    warnings: [],
    ...STAMPS,
    ...overrides,
  };
}

export function buildRouteStop(
  route: RouteRecord,
  overrides: Partial<RouteStopRecord> = {},
): RouteStopRecord {
  return {
    id: uuid(),
    route_id: route.id,
    name: "Main Market",
    sequence: 1,
    pickup_time: "07:30:00",
    drop_time: null,
    latitude: null,
    longitude: null,
    fee_amount: null,
    warnings: [],
    ...STAMPS,
    ...overrides,
  };
}

export interface TransportOptions {
  vehicles?: VehicleRecord[];
  drivers?: DriverRecord[];
  routes?: RouteRecord[];
  stops?: RouteStopRecord[];
  /** The driver ids on approved leave today. */
  onLeave?: string[];
  /** The caller's role covers one campus only, so a write to a shared record is a 403. */
  campusScoped?: boolean;
  /** The caller is this staff member and manages no route: they read only the routes they drive
   * or attend. */
  crewStaffId?: string;
  /** Who rides each route today, by route id. */
  manifests?: Record<string, ManifestRow[]>;
  /** The staff member behind each `staff_id` a create may name. */
  staffNames?: Record<string, string>;
}

export class TransportStore {
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  routes: RouteRecord[];
  stops: RouteStopRecord[];
  readonly onLeave: string[];
  readonly campusScoped: boolean;
  readonly crewStaffId: string | undefined;
  readonly manifests: Record<string, ManifestRow[]>;
  readonly staffNames: Record<string, string>;

  constructor(options: TransportOptions = {}) {
    this.vehicles = options.vehicles ?? [];
    this.drivers = options.drivers ?? [];
    this.routes = options.routes ?? [];
    this.stops = options.stops ?? [];
    this.onLeave = options.onLeave ?? [];
    this.campusScoped = options.campusScoped ?? false;
    this.crewStaffId = options.crewStaffId;
    this.manifests = options.manifests ?? {};
    this.staffNames = options.staffNames ?? {};
  }

  /** The route's stops in order, each with the warning its pickup time earns. */
  stopsOf(routeId: string): RouteStopRecord[] {
    const stops = this.stops
      .filter((stop) => stop.route_id === routeId)
      .sort((a, b) => a.sequence - b.sequence);
    let before = "";
    for (const stop of stops) {
      const pickup = stop.pickup_time ?? "";
      stop.warnings = pickup !== "" && pickup < before ? ["pickup_out_of_order"] : [];
      if (pickup !== "") before = pickup;
    }
    return stops;
  }

  /** The routes the caller reads: all of them, or a crew member's own. An inactive transport
   * record no longer opens its route. */
  readableRoutes(): RouteRecord[] {
    if (this.crewStaffId === undefined) return this.routes;
    const own = this.drivers
      .filter((row) => row.staff_id === this.crewStaffId && row.status === "active")
      .map((row) => row.id);
    return this.routes.filter((route) =>
      [route.driver_id, route.attendant_id].some((id) => !!id && own.includes(id)),
    );
  }

  /** Why this person cannot run a route today; empty when they can. */
  unavailable(person: DriverRecord): Unavailable[] {
    const today = new Date().toISOString().slice(0, 10);
    const reasons: Unavailable[] = [];
    if (person.status !== "active") reasons.push("inactive");
    if (
      person.transport_role === "driver" &&
      person.license_expiry &&
      person.license_expiry < today
    ) {
      reasons.push("license_expired");
    }
    if (this.onLeave.includes(person.id)) reasons.push("on_leave");
    return reasons;
  }

  /** The reasons a route shows for not being covered, as it is allocated now. */
  uncoveredReasons(route: RouteRecord): RouteRecord["uncovered_reasons"] {
    if (route.status !== "active") return [];
    const reasons: RouteRecord["uncovered_reasons"][number][] = [];
    const vehicle = this.vehicles.find((row) => row.id === route.vehicle_id);
    if (!vehicle) reasons.push("no_vehicle");
    else if (vehicle.status === "in_maintenance") reasons.push("vehicle_in_maintenance");
    else if (vehicle.status === "retired") reasons.push("vehicle_retired");
    const driver = this.drivers.find((row) => row.id === route.driver_id);
    if (!driver) return [...reasons, "no_driver"];
    if (driver.transport_role !== "driver") reasons.push("driver_wrong_role");
    for (const why of this.unavailable(driver)) reasons.push(`driver_${why}`);
    return reasons;
  }

  /** The expired papers of the vehicle the route has now. */
  routeWarnings(route: RouteRecord): RouteRecord["warnings"] {
    const vehicle = this.vehicles.find((row) => row.id === route.vehicle_id);
    if (route.status !== "active" || !vehicle || vehicle.status === "retired") return [];
    const today = new Date().toISOString().slice(0, 10);
    const warnings: RouteRecord["warnings"][number][] = [];
    if (vehicle.insurance_expiry && vehicle.insurance_expiry < today) {
      warnings.push("vehicle_insurance_expired");
    }
    if (vehicle.fitness_expiry && vehicle.fitness_expiry < today) {
      warnings.push("vehicle_fitness_expired");
    }
    return warnings;
  }

  refusesShared(record: { campus_id?: string | null }) {
    return this.campusScoped && !record.campus_id;
  }
}
