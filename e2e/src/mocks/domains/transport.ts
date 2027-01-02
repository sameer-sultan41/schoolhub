import { ORG_IDS } from "@/data/factories";
import { fail, harnessError, noContent, ok, pagedList } from "../envelope";
import { ordered, pageOf } from "../list";
import type { MockModule, MockRequest } from "../router";
import { colonAction, fieldError, REQUIRED } from "./attendance-mock-utils";
import { refusal } from "./attendance-register";
import {
  buildDriver,
  buildRoute,
  buildRouteStop,
  buildVehicle,
  type DriverRecord,
  type RouteRecord,
  type RouteStopRecord,
  TRANSPORT_MESSAGES,
  type TransportStore,
  UNAVAILABLE_MESSAGES,
  type VehicleRecord,
} from "./transport-store";

const bodyOf = (request: MockRequest) => (request.json() as Record<string, unknown> | null) ?? {};
const sharedRefusal = () => fail(403, TRANSPORT_MESSAGES.sharedRecord);
const gone = () => fail(404, "Not found.");

export interface ListRules<T> {
  /** Query parameter to column: equality, or "on or before" for a `__lte` one (null never is). */
  filters: Record<string, keyof T>;
  /** The columns `?search=` reads; every word must be in one of them. */
  search: readonly (keyof T)[];
  orderings: readonly (keyof T)[];
  /** Left out: the order the store holds, as `created_at` would give. */
  defaultOrdering?: string;
}

const PAGE_PARAMS = ["page", "page_size", "search", "ordering"];

const VEHICLE_LIST: ListRules<VehicleRecord> = {
  filters: {
    status: "status",
    vehicle_type: "vehicle_type",
    campus_id: "campus_id",
    insurance_expiry__lte: "insurance_expiry",
    fitness_expiry__lte: "fitness_expiry",
  },
  search: ["registration_no", "make_model"],
  orderings: [
    "registration_no",
    "capacity",
    "insurance_expiry",
    "fitness_expiry",
    "status",
    "created_at",
  ],
  defaultOrdering: "registration_no",
};

const DRIVER_LIST: ListRules<DriverRecord> = {
  filters: {
    status: "status",
    transport_role: "transport_role",
    campus_id: "campus_id",
    license_expiry__lte: "license_expiry",
  },
  search: ["staff_name", "employee_number", "license_no"],
  orderings: ["license_expiry", "status", "transport_role", "created_at"],
};

const ROUTE_LIST: ListRules<RouteRecord> = {
  filters: { status: "status", shift: "shift", campus_id: "campus_id", vehicle_id: "vehicle_id" },
  search: ["name", "code"],
  orderings: ["name", "code", "shift", "status", "created_at"],
  defaultOrdering: "name",
};

/** One page of `rows` as the viewset filters, searches and orders them. A parameter the API does
 * not have is a harness error: Django would ignore it and hide the mistake. */
export function listPage<T>(rows: readonly T[], params: URLSearchParams, rules: ListRules<T>) {
  const unknown = [...params.keys()].find(
    (key) => !PAGE_PARAMS.includes(key) && !(key in rules.filters),
  );
  if (unknown) return harnessError(`No mock for the list parameter ${unknown}`);
  const ordering = params.get("ordering") ?? rules.defaultOrdering;
  if (ordering && !rules.orderings.some((column) => column === ordering.replace(/^-/, ""))) {
    return harnessError(`No mock for ordering by ${ordering}`);
  }

  const text = (row: T, column: keyof T) => {
    const value = row[column];
    return typeof value === "string" ? value : "";
  };
  const words = (params.get("search") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const matching = rows.filter(
    (row) =>
      Object.entries(rules.filters).every(([param, column]) => {
        const wanted = params.get(param);
        if (!wanted) return true;
        const value = text(row, column);
        return param.endsWith("__lte") ? value !== "" && value <= wanted : value === wanted;
      }) &&
      words.every((word) =>
        rules.search.some((column) => text(row, column).toLowerCase().includes(word)),
      ),
  );
  return pageOf(ordering ? ordered(matching, ordering) : matching, params);
}

/**
 * The fleet and routes: `/vehicles` (with `:retire`), `/drivers`, `/routes` (with `:allocate` and
 * `:reorder-stops`), a route's stops, its manifest and `:report-delay`, over one store. It also serves the two named `/campuses`.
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
    api.get("/vehicles", ({ searchParams }) =>
      listPage(store.vehicles, searchParams, VEHICLE_LIST),
    );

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
    api.get("/drivers", ({ searchParams }) => listPage(store.drivers, searchParams, DRIVER_LIST));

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
  const find = (id: string | undefined) => store.readableRoutes().find((row) => row.id === id);

  /** `:allocate`: only the slots sent change, null clears one, and only a slot that changes is
   * checked: the vehicle, the driver, the attendant, then that they are two people. */
  function allocate(route: RouteRecord, body: Record<string, unknown>) {
    const changes = (field: "vehicle_id" | "driver_id" | "attendant_id") =>
      field in body && body[field] !== route[field];

    const vehicle = store.vehicles.find((row) => row.id === body["vehicle_id"]);
    if (body["vehicle_id"] && !vehicle) return harnessError("No such vehicle in the store");
    if (changes("vehicle_id") && vehicle && vehicle.status !== "active") {
      return refusal("vehicle_id", TRANSPORT_MESSAGES.vehicleNotActive);
    }

    const people: Record<string, DriverRecord | undefined> = {};
    for (const field of ["driver_id", "attendant_id"] as const) {
      const person = store.drivers.find((row) => row.id === body[field]);
      if (body[field] && !person) return harnessError(`No such ${field} in the store`);
      people[field] = person;
      if (!person || !changes(field)) continue;
      if (field === "driver_id" && person.transport_role !== "driver") {
        return refusal(field, TRANSPORT_MESSAGES.driverRole);
      }
      const [reason] = store.unavailable(person);
      if (reason) return refusal(field, UNAVAILABLE_MESSAGES[reason]);
    }

    const next = { ...route };
    if ("vehicle_id" in body) {
      next.vehicle_id = vehicle?.id ?? null;
      next.vehicle_registration_no = vehicle?.registration_no ?? null;
      next.vehicle_capacity = vehicle?.capacity ?? null;
    }
    if ("driver_id" in body) {
      next.driver_id = people["driver_id"]?.id ?? null;
      next.driver_name = people["driver_id"]?.staff_name ?? null;
    }
    if ("attendant_id" in body) {
      next.attendant_id = people["attendant_id"]?.id ?? null;
      next.attendant_name = people["attendant_id"]?.staff_name ?? null;
    }
    if (next.driver_id && next.driver_id === next.attendant_id) {
      const field = changes("attendant_id") ? "attendant_id" : "driver_id";
      return refusal(field, TRANSPORT_MESSAGES.samePerson);
    }
    Object.assign(route, next, {
      uncovered_reasons: store.uncoveredReasons(next),
      warnings: store.routeWarnings(next),
    });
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

  /** The refusal of a run the route does not make. */
  const otherShift = (route: RouteRecord, shift: unknown) =>
    route.shift === "both" || route.shift === shift
      ? undefined
      : refusal("shift", `This route does not run in the ${String(shift)}.`);

  function reportDelay(route: RouteRecord, request: MockRequest) {
    if (!request.headers["idempotency-key"]) return fieldError("idempotency_key", REQUIRED);
    if (route.status !== "active") return refusal("non_field", TRANSPORT_MESSAGES.inactiveRoute);
    const refused = otherShift(route, bodyOf(request)["shift"]);
    return refused ?? ok({ riders: store.manifests[route.id]?.length ?? 0 });
  }

  return (api) => {
    api.get("/routes/:id/manifest", ({ params, searchParams }) => {
      const route = find(params["id"]);
      if (!route) return gone();
      const shift = searchParams.get("shift");
      const refused = otherShift(route, shift);
      if (refused) return refused;
      if (searchParams.get("format") === "pdf") {
        const body = "%PDF-1.4 e2e manifest";
        return { status: 200, body, headers: { "content-type": "application/pdf" } };
      }
      return ok({
        route_id: route.id,
        route_name: route.name,
        date: new Date().toISOString().slice(0, 10),
        shift,
        riders: store.manifests[route.id] ?? [],
      });
    });
    api.get("/routes", ({ searchParams }) =>
      listPage(store.readableRoutes(), searchParams, ROUTE_LIST),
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
      if (action === "report-delay") return reportDelay(route, request);
      if (store.refusesShared(route)) return sharedRefusal();
      if (action === "allocate") return allocate(route, bodyOf(request));
      if (action === "reorder-stops") return reorder(route, bodyOf(request));
      return harnessError(`No mock for route :${action ?? ""}`);
    });
  };
}

function stopRoutes(store: TransportStore): MockModule {
  const find = (id: string | undefined) => store.readableRoutes().find((row) => row.id === id);

  return (api) => {
    api.get("/routes/:id/route-stops", (request) => {
      const route = find(request.params["id"]);
      return route ? ok(store.stopsOf(route.id)) : gone();
    });

    api.post("/routes/:id/route-stops", (request) => {
      const route = find(request.params["id"]);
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
