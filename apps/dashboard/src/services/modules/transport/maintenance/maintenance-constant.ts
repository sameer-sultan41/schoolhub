import { isIsoDate } from "@/lib/helpers";
import { enumUrlFilter, UUID_URL_FILTER } from "@/services/shared/transport";
import type { MaintenanceQuery, MaintenanceStatus, MaintenanceType } from "./maintenance-type";

/** The vehicle-maintenance module's constants. */

export const MAINTENANCE_LIST_RESOURCE = "maintenance";
export const MAINTENANCE_CATEGORIES_RESOURCE = "maintenance-expense-categories";

/** Every value, keyed so the compiler checks each set against the generated enum. */
const MAINTENANCE_TYPES_SET: Record<MaintenanceType, true> = {
  service: true,
  repair: true,
  inspection: true,
  tires: true,
  other: true,
};
export const MAINTENANCE_TYPES = Object.keys(MAINTENANCE_TYPES_SET) as MaintenanceType[];
export const DEFAULT_MAINTENANCE_TYPE: MaintenanceType = "service";
const MAINTENANCE_STATUSES_SET: Record<MaintenanceStatus, true> = {
  scheduled: true,
  in_progress: true,
  completed: true,
  canceled: true,
};
export const MAINTENANCE_STATUSES = Object.keys(MAINTENANCE_STATUSES_SET) as MaintenanceStatus[];

/** The next work falls due within the warning window, or is late. */
export const MAINTENANCE_DUE_FILTERS = ["soon"] as const;

/** Column id -> `?ordering=` field (`VehicleMaintenanceViewSet.ordering_fields`). */
export const MAINTENANCE_SORT_FIELD: Record<string, string> = {
  scheduled: "scheduled_on",
  performed: "performed_on",
  due: "next_due_on",
  cost: "cost",
  status: "status",
};
export const MAINTENANCE_SORTABLE_IDS = Object.keys(MAINTENANCE_SORT_FIELD);
/** None: the server's own order, newest entry first. */
export const MAINTENANCE_DEFAULT_SORTING: { id: string; desc: boolean }[] = [];

const DATE_URL_FILTER = { default: "", isValid: isIsoDate };
export const MAINTENANCE_URL_FILTERS = {
  status: enumUrlFilter(MAINTENANCE_STATUSES),
  type: enumUrlFilter(MAINTENANCE_TYPES),
  vehicle: UUID_URL_FILTER,
  campus: UUID_URL_FILTER,
  due: enumUrlFilter(MAINTENANCE_DUE_FILTERS),
  from: DATE_URL_FILTER,
  to: DATE_URL_FILTER,
};

/** The serializers' largest values (`MAX_REPEAT_MONTHS`, `MAX_ODOMETER_KM`). */
export const REPEAT_MONTHS_MAX = 120;
export const ODOMETER_KM_MAX = 2_147_483_647;

/** The fields a server error may name, shown under their input. */
export const MAINTENANCE_ERROR_FIELDS = [
  "vehicle_id",
  "maintenance_type",
  "description",
  "supplier_id",
  "scheduled_on",
  "repeat_months",
] as const;
export const START_MAINTENANCE_ERROR_FIELDS = ["down_from"] as const;
export const COMPLETE_MAINTENANCE_ERROR_FIELDS = [
  "performed_on",
  "down_from",
  "down_until",
  "odometer_km",
  "cost",
] as const;
/** Asked only while there is a cost to send to finance. */
export const MAINTENANCE_FINANCE_ERROR_FIELDS = [
  "tax_amount",
  "expense_category_id",
  "payment_method",
] as const;
export const CORRECT_ODOMETER_ERROR_FIELDS = ["odometer_km"] as const;

/** A camelCase query key and the list's query param for it. */
export const MAINTENANCE_QUERY_FIELDS: ReadonlyArray<readonly [keyof MaintenanceQuery, string]> = [
  ["page", "page"],
  ["pageSize", "page_size"],
  ["ordering", "ordering"],
  ["search", "search"],
  ["status", "status"],
  ["maintenanceType", "maintenance_type"],
  ["vehicleId", "vehicle_id"],
  ["campusId", "campus_id"],
  ["nextDueOnLte", "next_due_on__lte"],
  ["performedOnGte", "performed_on__gte"],
  ["performedOnLte", "performed_on__lte"],
];
