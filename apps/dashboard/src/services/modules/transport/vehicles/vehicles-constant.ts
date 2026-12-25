import { enumUrlFilter, UUID_URL_FILTER } from "@/services/shared/transport";
import type { VehicleOwnership, VehiclesQuery, VehicleStatus, VehicleType } from "./vehicles-type";

/** The vehicles module's constants. */

export const VEHICLES_LIST_RESOURCE = "vehicles";
/** The active vehicles the allocate dialog offers. */
export const VEHICLES_OPTIONS_RESOURCE = "vehicle-options";

/** Every vehicle, retired ones too, for a filter. */
export const VEHICLES_ALL_RESOURCE = "vehicles-all";

/** Every value, keyed so the compiler checks each set against the generated enum. */
const VEHICLE_TYPES_SET: Record<VehicleType, true> = {
  bus: true,
  van: true,
  coaster: true,
  car: true,
  other: true,
};
export const VEHICLE_TYPES = Object.keys(VEHICLE_TYPES_SET) as VehicleType[];
const VEHICLE_OWNERSHIPS_SET: Record<VehicleOwnership, true> = {
  owned: true,
  leased: true,
  contracted: true,
};
export const VEHICLE_OWNERSHIPS = Object.keys(VEHICLE_OWNERSHIPS_SET) as VehicleOwnership[];
const VEHICLE_STATUSES_SET: Record<VehicleStatus, true> = {
  active: true,
  in_maintenance: true,
  retired: true,
};
export const VEHICLE_STATUSES = Object.keys(VEHICLE_STATUSES_SET) as VehicleStatus[];
export const VEHICLE_STATUS_ACTIVE: VehicleStatus = "active";
export const VEHICLE_STATUS_RETIRED: VehicleStatus = "retired";
export const DEFAULT_VEHICLE_TYPE: VehicleType = "bus";
/** The model's default. */
export const DEFAULT_VEHICLE_OWNERSHIP: VehicleOwnership = "owned";

/** Which document is due: each maps to its own `*_expiry__lte`. */
export const VEHICLE_EXPIRY_FILTERS = ["insurance", "fitness"] as const;

/** Column id -> `?ordering=` field (`VehicleViewSet.ordering_fields`). */
export const VEHICLES_SORT_FIELD: Record<string, string> = {
  registration: "registration_no",
  capacity: "capacity",
  insurance: "insurance_expiry",
  fitness: "fitness_expiry",
  status: "status",
};
export const VEHICLES_SORTABLE_IDS = Object.keys(VEHICLES_SORT_FIELD);
export const VEHICLES_DEFAULT_SORTING = [{ id: "registration", desc: false }];
export const VEHICLES_URL_FILTERS = {
  status: enumUrlFilter(VEHICLE_STATUSES),
  type: enumUrlFilter(VEHICLE_TYPES),
  campus: UUID_URL_FILTER,
  due: enumUrlFilter(VEHICLE_EXPIRY_FILTERS),
};

/** `Vehicle`'s column lengths, and the serializer's largest capacity. */
export const VEHICLE_REGISTRATION_MAX = 50;
export const VEHICLE_MAKE_MODEL_MAX = 100;
export const VEHICLE_CAPACITY_MAX = 32767;

/** The fields a server error may name, shown under their input. */
export const VEHICLE_ERROR_FIELDS = [
  "registration_no",
  "vehicle_type",
  "make_model",
  "capacity",
  "campus_id",
  "ownership",
  "insurance_expiry",
  "fitness_expiry",
  "registration_file_id",
  "insurance_file_id",
] as const;

/** A camelCase query key and the list's query param for it. */
export const VEHICLES_QUERY_FIELDS: ReadonlyArray<readonly [keyof VehiclesQuery, string]> = [
  ["page", "page"],
  ["pageSize", "page_size"],
  ["ordering", "ordering"],
  ["search", "search"],
  ["status", "status"],
  ["vehicleType", "vehicle_type"],
  ["campusId", "campus_id"],
  ["insuranceExpiryLte", "insurance_expiry__lte"],
  ["fitnessExpiryLte", "fitness_expiry__lte"],
];
