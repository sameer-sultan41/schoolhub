import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type { AssetCondition, AssetStatus } from "./assets-type";

/** The assets' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const ASSETS_RESOURCE = "assets";
export const ASSET_PHOTOS_RESOURCE = "asset-photos";

/** Every status and condition, keyed so the compiler checks the sets against the generated enums. */
const ASSET_STATUS_SET: Record<AssetStatus, true> = {
  in_store: true,
  assigned: true,
  under_maintenance: true,
  disposed: true,
  lost: true,
};
export const ASSET_STATUSES = Object.keys(ASSET_STATUS_SET) as AssetStatus[];

const ASSET_CONDITION_SET: Record<AssetCondition, true> = {
  new: true,
  good: true,
  fair: true,
  poor: true,
  broken: true,
};
export const ASSET_CONDITIONS = Object.keys(ASSET_CONDITION_SET) as AssetCondition[];

/** The `Asset` column lengths. */
export const ASSET_TAG_MAX = 50;
export const ASSET_NAME_MAX = 150;
export const ASSET_SERIAL_NO_MAX = 100;
/** `AssetDisposeSerializer.reason` and `AssetRecoverSerializer.reason`. */
export const ASSET_REASON_MAX = 1000;

/** The most assets one bulk assignment and one label sheet take. */
export const BULK_ASSIGN_MAX = 100;
export const LABELS_MAX = 500;

export const ASSET_LABELS_FILENAME = "asset-labels.pdf";

/** `assets/import_assets.py`'s columns. */
export const ASSET_IMPORT_REQUIRED_COLUMNS = ["name", "category", "campus_code"] as const;
export const ASSET_IMPORT_OPTIONAL_COLUMNS = [
  "asset_tag",
  "serial_no",
  "condition",
  "purchase_date",
  "purchase_cost",
  "warranty_expiry",
] as const;
export const ASSET_IMPORT_MAX_ROWS = 1000;
export const ASSET_IMPORT_JOB_STORAGE_PREFIX = "schoolhub:asset-import-job:";

/** Column id -> `AssetViewSet.ordering_fields`. */
export const ASSETS_SORT_FIELD: Readonly<Record<string, string>> = {
  asset_tag: "asset_tag",
  name: "name",
  status: "status",
  purchase_date: "purchase_date",
  warranty_expiry: "warranty_expiry",
};
export const ASSETS_SORTABLE_IDS = Object.keys(ASSETS_SORT_FIELD);
/** The API's own default order. */
export const ASSETS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "asset_tag", desc: false },
];

/** The columns a viewer without the matching keys does not get. */
export const ASSETS_SELECT_COLUMN_ID = "select";
export const ASSETS_ACTIONS_COLUMN_ID = "actions";

/** `needs_details` in the URL when the filter is on. */
export const NEEDS_DETAILS_ON = "true";

const STATUS_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...ASSET_STATUSES];
const ID_FILTER = { default: "", isValid: isUuid };

/** The list's URL filters (`useDataGridUrlState`). */
export const ASSETS_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) => STATUS_FILTER_VALUES.includes(value),
  },
  category: ID_FILTER,
  campus: ID_FILTER,
  supplier: ID_FILTER,
  staff: ID_FILTER,
  room: ID_FILTER,
  needs_details: { default: "", isValid: (value: string) => value === NEEDS_DETAILS_ON },
};

/** The form fields a server error may name; any other is the form's own message. */
export const ASSET_ERROR_FIELDS = [
  "asset_tag",
  "name",
  "asset_category_id",
  "serial_no",
  "campus_id",
  "supplier_id",
  "purchase_date",
  "purchase_cost",
  "warranty_expiry",
  "photo_file_id",
  "condition",
] as const;

/** The "none" option of an optional picker: a `SelectItem` can't carry `""`. */
export const NO_ASSET_REFERENCE_OPTION = "none";
