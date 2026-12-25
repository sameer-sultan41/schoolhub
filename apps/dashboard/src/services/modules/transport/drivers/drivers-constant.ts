import { enumUrlFilter, UUID_URL_FILTER } from "@/services/shared/transport";
import type { DriversQuery, TransportActiveStatus, TransportRole } from "./drivers-type";

/** The drivers module's constants. */

export const DRIVERS_LIST_RESOURCE = "drivers";
/** The active transport staff the allocate dialog offers. */
export const DRIVERS_OPTIONS_RESOURCE = "driver-options";

/** Every value, keyed so the compiler checks each set against the generated enum. */
const TRANSPORT_ROLES_SET: Record<TransportRole, true> = {
  driver: true,
  conductor: true,
  attendant: true,
};
export const TRANSPORT_ROLES = Object.keys(TRANSPORT_ROLES_SET) as TransportRole[];
/** The one role that needs a licence and may drive a route. */
export const TRANSPORT_ROLE_DRIVER: TransportRole = "driver";
const TRANSPORT_ACTIVE_STATUSES_SET: Record<TransportActiveStatus, true> = {
  active: true,
  inactive: true,
};
export const TRANSPORT_ACTIVE_STATUSES = Object.keys(
  TRANSPORT_ACTIVE_STATUSES_SET,
) as TransportActiveStatus[];
export const TRANSPORT_STATUS_ACTIVE: TransportActiveStatus = "active";

/** The one value of the "licence due" filter. */
export const DRIVER_LICENCE_DUE = "licence";

/** Column id -> `?ordering=` field (`DriverViewSet.ordering_fields`; there is none for the name). */
export const DRIVERS_SORT_FIELD: Record<string, string> = {
  role: "transport_role",
  licenceExpiry: "license_expiry",
  status: "status",
};
export const DRIVERS_SORTABLE_IDS = Object.keys(DRIVERS_SORT_FIELD);
export const DRIVERS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [];
export const DRIVERS_URL_FILTERS = {
  status: enumUrlFilter(TRANSPORT_ACTIVE_STATUSES),
  role: enumUrlFilter(TRANSPORT_ROLES),
  campus: UUID_URL_FILTER,
  due: enumUrlFilter([DRIVER_LICENCE_DUE]),
};

/** `Driver.license_no` / `.license_type` lengths. */
export const DRIVER_LICENCE_MAX = 50;

/** The fields a server error may name, shown under their input. */
export const DRIVER_ERROR_FIELDS = [
  "staff_id",
  "transport_role",
  "license_no",
  "license_type",
  "license_expiry",
  "verification_date",
  "status",
] as const;

/** A camelCase query key and the list's query param for it. */
export const DRIVERS_QUERY_FIELDS: ReadonlyArray<readonly [keyof DriversQuery, string]> = [
  ["page", "page"],
  ["pageSize", "page_size"],
  ["ordering", "ordering"],
  ["search", "search"],
  ["status", "status"],
  ["transportRole", "transport_role"],
  ["campusId", "campus_id"],
  ["licenseExpiryLte", "license_expiry__lte"],
];
