import { TRANSPORT_ACTIVE_STATUSES } from "@/services/modules/transport/drivers/drivers-constant";
import { enumUrlFilter, UUID_URL_FILTER } from "@/services/shared/transport";
import type { RouteDelayReason, RouteShift, RoutesQuery, TripShift } from "./routes-type";

/** The routes module's constants. */

export const ROUTES_LIST_RESOURCE = "routes";
export const ROUTE_DETAIL_RESOURCE = "route";
/** Every active route, for a select. */
export const ROUTES_OPTIONS_RESOURCE = "route-options";

/** Every shift, keyed so the compiler checks the set against the generated enum. */
const ROUTE_SHIFTS_SET: Record<RouteShift, true> = { morning: true, afternoon: true, both: true };
export const ROUTE_SHIFTS = Object.keys(ROUTE_SHIFTS_SET) as RouteShift[];
/** The model's default. */
export const DEFAULT_ROUTE_SHIFT: RouteShift = "both";

export const ROUTE_MANIFEST_RESOURCE = "route-manifest";

/** The runs each shift of a route makes. */
export const TRIPS_OF_SHIFT: Record<RouteShift, readonly TripShift[]> = {
  morning: ["morning"],
  afternoon: ["afternoon"],
  both: ["morning", "afternoon"],
};
export const TRIP_SHIFTS = TRIPS_OF_SHIFT.both;
/** Until this hour the morning run is shown first. */
export const AFTERNOON_STARTS_AT = 12;

const DELAY_REASONS_SET: Record<RouteDelayReason, true> = {
  traffic: true,
  vehicle_problem: true,
  weather: true,
  road_closed: true,
  late_start: true,
  other: true,
};
export const DELAY_REASONS = Object.keys(DELAY_REASONS_SET) as RouteDelayReason[];
/** The serializer's `MIN_DELAY_MINUTES` and `MAX_DELAY_MINUTES`. */
export const DELAY_MINUTES_MIN = 5;
export const DELAY_MINUTES_MAX = 180;

/** Column id -> `?ordering=` field (`RouteViewSet.ordering_fields`). */
export const ROUTES_SORT_FIELD: Record<string, string> = {
  name: "name",
  shift: "shift",
  status: "status",
};
export const ROUTES_SORTABLE_IDS = Object.keys(ROUTES_SORT_FIELD);
export const ROUTES_DEFAULT_SORTING = [{ id: "name", desc: false }];
export const ROUTES_URL_FILTERS = {
  status: enumUrlFilter(TRANSPORT_ACTIVE_STATUSES),
  shift: enumUrlFilter(ROUTE_SHIFTS),
  campus: UUID_URL_FILTER,
};

/** `Route.name` / `.code` lengths. */
export const ROUTE_NAME_MAX = 100;
export const ROUTE_CODE_MAX = 20;

/** The fields a server error may name, shown under their input. */
export const ROUTE_ERROR_FIELDS = [
  "name",
  "code",
  "campus_id",
  "shift",
  "default_fee_amount",
  "status",
] as const;
export const ALLOCATE_ERROR_FIELDS = ["vehicle_id", "driver_id", "attendant_id"] as const;

export const REPORT_DELAY_ERROR_FIELDS = ["shift", "minutes", "reason"] as const;

/** A camelCase query key and the list's query param for it. */
export const ROUTES_QUERY_FIELDS: ReadonlyArray<readonly [keyof RoutesQuery, string]> = [
  ["page", "page"],
  ["pageSize", "page_size"],
  ["ordering", "ordering"],
  ["search", "search"],
  ["status", "status"],
  ["shift", "shift"],
  ["campusId", "campus_id"],
];
