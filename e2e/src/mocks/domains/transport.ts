import type { ApiSchemas } from "@schoolhub/api-client";
import { ORG_IDS, uuid } from "@/data/factories";
import { fail, harnessError, noContent, ok, pagedList } from "../envelope";
import { ordered, pageOf } from "../list";
import type { MockModule, MockRequest } from "../router";
import { colonAction, fieldError, REQUIRED } from "./attendance-mock-utils";
import { refusal } from "./attendance-register";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export type VehicleRecord = Mutable<ApiSchemas["Vehicle"]>;
export type DriverRecord = Mutable<ApiSchemas["Driver"]>;
export type RouteRecord = Mutable<ApiSchemas["Route"]>;
export type RouteStopRecord = Mutable<ApiSchemas["RouteStop"]>;

/** The transport services' own sentences, copied verbatim (L5). */
export const TRANSPORT_MESSAGES = {
  duplicateRegistration: "Another vehicle in the fleet already has this registration number.",
  retiredIsFinal: "A retired vehicle cannot be changed.",
  duplicateDriver: "This staff member already has a transport record.",
  sharedRecord: "Only a role covering every campus can change a record shared by all campuses.",
  driverRole: "Only someone registered as a driver can drive a route.",
  driverOnLeave: "This staff member is on leave today.",
  wrongStopList: "List every stop of this route exactly once.",
} as const;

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
    driver_id: null,
    driver_name: null,
    attendant_id: null,
    attendant_name: null,
    uncovered_reasons: ["no_vehicle", "no_driver"],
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
  readonly staffNames: Record<string, string>;

  constructor(options: TransportOptions = {}) {
    this.vehicles = options.vehicles ?? [];
    this.drivers = options.drivers ?? [];
    this.routes = options.routes ?? [];
    this.stops = options.stops ?? [];
    this.onLeave = options.onLeave ?? [];
    this.campusScoped = options.campusScoped ?? false;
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

  refusesShared(record: { campus_id?: string | null }) {
    return this.campusScoped && !record.campus_id;
  }
}

const bodyOf = (request: MockRequest) => (request.json() as Record<string, unknown> | null) ?? {};
const sharedRefusal = () => fail(403, TRANSPORT_MESSAGES.sharedRecord);
const gone = () => fail(404, "Not found.");

/**
 * The fleet and routes: `/vehicles` (with `:retire`), `/drivers`, `/routes` (with `:allocate` and
 * `:reorder-stops`) and a route's stops, over one store. It also serves the two named `/campuses`.
 * Whether the server agrees is the Django suite's job (`apps/transport/`).
 */
export function transportModule(store: TransportStore): MockModule {
  return (api) => {
    api.get("/campuses", () =>
      pagedList([
        { id: ORG_IDS.mainCampus, name: "Main Campus" },
        { id: ORG_IDS.northCampus, name: "North Campus" },
      ]),
    );
    vehicleRoutes(store)(api);
    driverRoutes(store)(api);
    routeRoutes(store)(api);
    stopRoutes(store)(api);
  };
}

function vehicleRoutes(store: TransportStore): MockModule {
  const isTaken = (body: Record<string, unknown>, id?: string) =>
    store.vehicles.some(
      (row) =>
        row.id !== id &&
        row.status !== "retired" &&
        row.registration_no === body["registration_no"],
    );

  return (api) => {
    api.get("/vehicles", ({ searchParams }) => {
      const status = searchParams.get("status");
      const insuranceBy = searchParams.get("insurance_expiry__lte");
      const matching = store.vehicles.filter(
        (row) =>
          (!status || row.status === status) &&
          (!insuranceBy || (!!row.insurance_expiry && row.insurance_expiry <= insuranceBy)),
      );
      return pageOf(
        ordered(matching, searchParams.get("ordering") ?? "registration_no"),
        searchParams,
      );
    });

    api.post("/vehicles", (request) => {
      const body = bodyOf(request);
      if (!body["registration_no"]) return fieldError("registration_no", REQUIRED);
      if (isTaken(body)) return fail(409, TRANSPORT_MESSAGES.duplicateRegistration);
      const created = buildVehicle(body);
      store.vehicles.push(created);
      return ok(created, { status: 201 });
    });

    api.patch("/vehicles/:id", (request) => {
      const vehicle = store.vehicles.find((row) => row.id === request.params["id"]);
      if (!vehicle) return gone();
      if (store.refusesShared(vehicle)) return sharedRefusal();
      const body = bodyOf(request);
      if (isTaken(body, vehicle.id)) return fail(409, TRANSPORT_MESSAGES.duplicateRegistration);
      Object.assign(vehicle, body);
      return ok(vehicle);
    });

    api.post("/vehicles/:action", (request) => {
      const { id, action } = colonAction(request.params["action"]);
      if (action !== "retire") return harnessError(`No mock for vehicle :${action ?? ""}`);
      const vehicle = store.vehicles.find((row) => row.id === id);
      if (!vehicle) return gone();
      if (store.refusesShared(vehicle)) return sharedRefusal();
      if (vehicle.status === "retired") {
        return refusal("non_field", TRANSPORT_MESSAGES.retiredIsFinal);
      }
      vehicle.status = "retired";
      return ok(vehicle);
    });
  };
}

function driverRoutes(store: TransportStore): MockModule {
  return (api) => {
    api.get("/drivers", ({ searchParams }) => {
      const status = searchParams.get("status");
      return pageOf(
        store.drivers.filter((row) => !status || row.status === status),
        searchParams,
      );
    });

    api.post("/drivers", (request) => {
      const body = bodyOf(request);
      const staffId = body["staff_id"];
      if (typeof staffId !== "string") return fieldError("staff_id", REQUIRED);
      if (store.drivers.some((row) => row.staff_id === staffId)) {
        return fail(409, TRANSPORT_MESSAGES.duplicateDriver);
      }
      const created = buildDriver({
        ...(body as Partial<DriverRecord>),
        staff_name: store.staffNames[staffId] ?? "",
      });
      store.drivers.push(created);
      return ok(created, { status: 201 });
    });
  };
}

function routeRoutes(store: TransportStore): MockModule {
  const find = (id: string | undefined) => store.routes.find((row) => row.id === id);

  /** `:allocate`: only the slots sent change; null clears one. */
  function allocate(route: RouteRecord, body: Record<string, unknown>) {
    const driver = store.drivers.find((row) => row.id === body["driver_id"]);
    if (driver && driver.transport_role !== "driver") {
      return refusal("driver_id", TRANSPORT_MESSAGES.driverRole);
    }
    if (driver && store.onLeave.includes(driver.id)) {
      return refusal("driver_id", TRANSPORT_MESSAGES.driverOnLeave);
    }
    if ("vehicle_id" in body) {
      const vehicle = store.vehicles.find((row) => row.id === body["vehicle_id"]);
      route.vehicle_id = vehicle?.id ?? null;
      route.vehicle_registration_no = vehicle?.registration_no ?? null;
      route.vehicle_capacity = vehicle?.capacity ?? null;
    }
    if ("driver_id" in body) {
      route.driver_id = driver?.id ?? null;
      route.driver_name = driver?.staff_name ?? null;
    }
    route.uncovered_reasons = [
      ...(route.vehicle_id ? [] : (["no_vehicle"] as const)),
      ...(route.driver_id ? [] : (["no_driver"] as const)),
    ];
    return ok(route);
  }

  function reorder(route: RouteRecord, body: Record<string, unknown>) {
    const ids = (body["stop_ids"] as string[] | undefined) ?? [];
    const stops = store.stopsOf(route.id);
    if (ids.length !== stops.length || !stops.every((stop) => ids.includes(stop.id))) {
      return refusal("stop_ids", TRANSPORT_MESSAGES.wrongStopList);
    }
    for (const stop of stops) stop.sequence = ids.indexOf(stop.id) + 1;
    return ok(store.stopsOf(route.id));
  }

  return (api) => {
    api.get("/routes", ({ searchParams }) =>
      pageOf(ordered(store.routes, searchParams.get("ordering") ?? "name"), searchParams),
    );
    api.get("/routes/:id", (request) => {
      const route = find(request.params["id"]);
      return route ? ok(route) : gone();
    });
    api.post("/routes", (request) => {
      const created = buildRoute(bodyOf(request));
      store.routes.push(created);
      return ok(created, { status: 201 });
    });
    api.post("/routes/:action", (request) => {
      const { id, action } = colonAction(request.params["action"]);
      const route = find(id);
      if (!route) return gone();
      if (store.refusesShared(route)) return sharedRefusal();
      if (action === "allocate") return allocate(route, bodyOf(request));
      if (action === "reorder-stops") return reorder(route, bodyOf(request));
      return harnessError(`No mock for route :${action ?? ""}`);
    });
  };
}

function stopRoutes(store: TransportStore): MockModule {
  return (api) => {
    api.get("/routes/:id/route-stops", (request) => ok(store.stopsOf(request.params["id"] ?? "")));

    api.post("/routes/:id/route-stops", (request) => {
      const route = store.routes.find((row) => row.id === request.params["id"]);
      if (!route) return gone();
      const body = bodyOf(request);
      if (!body["name"]) return fieldError("name", REQUIRED);
      const created = buildRouteStop(route, {
        ...(body as Partial<RouteStopRecord>),
        sequence: store.stopsOf(route.id).length + 1,
      });
      store.stops.push(created);
      store.stopsOf(route.id);
      return ok(created, { status: 201 });
    });

    api.delete("/routes/:id/route-stops/:stopId", (request) => {
      store.stops = store.stops.filter((stop) => stop.id !== request.params["stopId"]);
      return noContent();
    });
  };
}
