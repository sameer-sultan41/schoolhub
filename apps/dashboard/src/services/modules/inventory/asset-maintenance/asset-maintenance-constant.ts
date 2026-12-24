import { FILTER_ALL } from "@/lib/constants";
import { isIsoDate, isUuid } from "@/lib/helpers";
import type { AssetMaintenanceStatus, AssetMaintenanceType } from "./asset-maintenance-type";

/** The maintenance records' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const ASSET_MAINTENANCE_RESOURCE = "asset-maintenance";

/** Every type and status, keyed so the compiler checks the sets against the generated enums. */
const MAINTENANCE_TYPE_SET: Record<AssetMaintenanceType, true> = {
  repair: true,
  service: true,
  inspection: true,
  calibration: true,
};
export const MAINTENANCE_TYPES = Object.keys(MAINTENANCE_TYPE_SET) as AssetMaintenanceType[];

const MAINTENANCE_STATUS_SET: Record<AssetMaintenanceStatus, true> = {
  scheduled: true,
  in_progress: true,
  completed: true,
  canceled: true,
};
export const MAINTENANCE_STATUSES = Object.keys(MAINTENANCE_STATUS_SET) as AssetMaintenanceStatus[];

/** Column id -> `AssetMaintenanceViewSet.ordering_fields`. */
export const MAINTENANCE_SORT_FIELD: Readonly<Record<string, string>> = {
  scheduled_on: "scheduled_on",
  performed_on: "performed_on",
  next_due_on: "next_due_on",
  created_at: "created_at",
};
export const MAINTENANCE_SORTABLE_IDS = Object.keys(MAINTENANCE_SORT_FIELD);
/** The API's own default order. */
export const MAINTENANCE_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "created_at", desc: true },
];

const ID_FILTER = { default: "", isValid: isUuid };
const oneOf = (values: readonly string[]) => ({
  default: FILTER_ALL,
  isValid: (value: string) => value === FILTER_ALL || values.includes(value),
});

/** The list's URL filters (`useDataGridUrlState`). */
export const MAINTENANCE_URL_FILTERS = {
  status: oneOf(MAINTENANCE_STATUSES),
  type: oneOf(MAINTENANCE_TYPES),
  asset: ID_FILTER,
  campus: ID_FILTER,
  supplier: ID_FILTER,
  due_before: { default: "", isValid: isIsoDate },
};

/** The cost fields a server error may name when the category has its picker. */
const COST_ERROR_FIELDS = ["cost", "tax_amount", "payment_method"] as const;

/** The form fields a server error may name; any other is the form's own message. */
export const MAINTENANCE_ERROR_FIELDS = [
  "asset_id",
  "maintenance_type",
  "description",
  "scheduled_on",
  "performed_on",
  "next_due_on",
  "supplier_id",
  ...COST_ERROR_FIELDS,
] as const;
export const COMPLETE_ERROR_FIELDS = ["performed_on", "next_due_on", ...COST_ERROR_FIELDS] as const;

/** The "none" option of an optional picker: a `SelectItem` can't carry `""`. */
export const NO_MAINTENANCE_REFERENCE_OPTION = "none";
