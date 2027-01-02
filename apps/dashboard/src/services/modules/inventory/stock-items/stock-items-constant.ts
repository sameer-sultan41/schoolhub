import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type { StockItemStatus } from "./stock-items-type";

/** The stock items' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const STOCK_ITEMS_RESOURCE = "stock-items";
export const STOCK_PURCHASES_RESOURCE = "stock-purchases";
export const STOCK_TRANSFER_TARGETS_RESOURCE = "stock-transfer-targets";
/** The active items of a campus, as a purchase order line's picker reads them. */
export const ORDERABLE_STOCK_RESOURCE = "orderable-stock-items";
/** The stock items one search of that picker shows. */
export const ORDERABLE_STOCK_PAGE_SIZE = 20;

/** Every status, keyed so the compiler checks the set against the generated enum. */
const STOCK_ITEM_STATUS_SET: Record<StockItemStatus, true> = { active: true, inactive: true };
export const STOCK_ITEM_STATUSES = Object.keys(STOCK_ITEM_STATUS_SET) as StockItemStatus[];

/** The `StockItem` column lengths. */
export const STOCK_ITEM_NAME_MAX = 150;
export const STOCK_ITEM_SKU_MAX = 50;
export const STOCK_ITEM_UNIT_MAX = 20;
export const STOCK_ITEM_LOCATION_MAX = 100;

/** Column id -> `StockItemViewSet.ordering_fields`. */
export const STOCK_ITEMS_SORT_FIELD: Readonly<Record<string, string>> = {
  name: "name",
  sku: "sku",
  current_quantity: "current_quantity",
  status: "status",
};
export const STOCK_ITEMS_SORTABLE_IDS = Object.keys(STOCK_ITEMS_SORT_FIELD);
/** The API's own default order. */
export const STOCK_ITEMS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "name", desc: false },
];

/** The table's row-actions column id: hidden for a viewer who can only read. */
export const STOCK_ITEMS_ACTIONS_COLUMN_ID = "actions";

/** `below_reorder` in the URL when the filter is on. */
export const BELOW_REORDER_ON = "true";

const STATUS_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...STOCK_ITEM_STATUSES];
const ID_FILTER = { default: "", isValid: isUuid };

/** The list's URL filters (`useDataGridUrlState`). */
export const STOCK_ITEMS_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) => STATUS_FILTER_VALUES.includes(value),
  },
  category: ID_FILTER,
  campus: ID_FILTER,
  below_reorder: { default: "", isValid: (value: string) => value === BELOW_REORDER_ON },
};

/** The form fields a server error may name; any other is the form's own message. */
export const STOCK_ITEM_ERROR_FIELDS = [
  "name",
  "sku",
  "asset_category_id",
  "unit",
  "campus_id",
  "storage_location",
  "reorder_level",
] as const;
/** Fields only a new item's form has. */
export const STOCK_ITEM_CREATE_ERROR_FIELDS = [
  ...STOCK_ITEM_ERROR_FIELDS,
  "opening_quantity",
  "opening_unit_cost",
] as const;

/** What a refused opening cost correction may name. */
export const OPENING_COST_ERROR_FIELDS = ["unit_cost"] as const;

/** `stock_items/import_stock_items.py`'s columns. */
export const STOCK_IMPORT_REQUIRED_COLUMNS = ["name", "unit", "campus_code"] as const;
export const STOCK_IMPORT_OPTIONAL_COLUMNS = [
  "sku",
  "category",
  "storage_location",
  "reorder_level",
  "opening_quantity",
  "opening_unit_cost",
] as const;
export const STOCK_IMPORT_JOB_STORAGE_PREFIX = "schoolhub:stock-import-job:";

/** The "none" option of the category picker: a `SelectItem` can't carry `""`. */
export const NO_STOCK_CATEGORY_OPTION = "none";
