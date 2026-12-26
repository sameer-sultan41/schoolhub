import { isIsoDate, isUuid } from "@/lib/helpers";
import { ASSET_STATUSES } from "@/services/modules/inventory/assets/assets-constant";
import type {
  InventoryReportFormValues,
  InventoryReportKind,
  InventoryReportKindFields,
  InventoryReportQuery,
} from "./inventory-reports-type";

/** The inventory reports' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const INVENTORY_REPORT_RESOURCE = "report";

const PERIOD: InventoryReportKindFields = { period: true, asOf: false, asset: false };

/** Which inputs each kind takes, mirroring the API's `REPORTS[kind].filters`. */
export const INVENTORY_REPORT_KIND_FIELDS: Record<InventoryReportKind, InventoryReportKindFields> =
  {
    "asset-register": { period: false, asOf: false, asset: true },
    "stock-valuation": { period: false, asOf: true, asset: false },
    "stock-consumption": PERIOD,
    procurement: PERIOD,
    "procurement-spend": PERIOD,
    "audit-variance": PERIOD,
    "maintenance-cost": PERIOD,
  };

/** The kinds in the picker's order (the module doc's §13). */
export const INVENTORY_REPORT_KINDS = Object.keys(
  INVENTORY_REPORT_KIND_FIELDS,
) as InventoryReportKind[];

export const DEFAULT_INVENTORY_REPORT_KIND: InventoryReportKind = "asset-register";

const DATE_FILTER = { default: "", isValid: (value: string) => value === "" || isIsoDate(value) };
const ID_FILTER = { default: "", isValid: (value: string) => value === "" || isUuid(value) };
const STATUS_VALUES: readonly string[] = ["", ...ASSET_STATUSES];

/** The report form's URL filters (`useDataGridUrlState`). Every blank is no filter. */
export const INVENTORY_REPORT_URL_FILTERS: Record<
  keyof InventoryReportFormValues,
  { default: string; isValid: (value: string) => boolean }
> = {
  kind: {
    default: DEFAULT_INVENTORY_REPORT_KIND,
    isValid: (value) => Object.hasOwn(INVENTORY_REPORT_KIND_FIELDS, value),
  },
  campus: ID_FILTER,
  category: ID_FILTER,
  status: { default: "", isValid: (value) => STATUS_VALUES.includes(value) },
  staff: ID_FILTER,
  as_of: DATE_FILTER,
  from: DATE_FILTER,
  to: DATE_FILTER,
};

/** The report table keeps the server's row order, and its columns change with the kind. */
export const INVENTORY_REPORT_SORTABLE_IDS: readonly string[] = [];
export const INVENTORY_REPORT_DEFAULT_SORTING: { id: string; desc: boolean }[] = [];
export const INVENTORY_REPORT_HIDEABLE_IDS: readonly string[] = [];

/** `InventoryReportQuery` key -> the API's name for it, in the query string and the export body;
 * the kind is in the path. */
export const INVENTORY_REPORT_QUERY_FIELDS: ReadonlyArray<
  readonly [Exclude<keyof InventoryReportQuery, "kind">, string]
> = [
  ["campusId", "campus_id"],
  ["assetCategoryId", "asset_category_id"],
  ["status", "status"],
  ["holderStaffId", "holder_staff_id"],
  ["asOf", "as_of"],
  ["dateFrom", "date_from"],
  ["dateTo", "date_to"],
];

/** The downloaded file's name hint (the server's `Content-Disposition` wins cross-origin). */
export const INVENTORY_REPORT_FILENAME_PREFIX = "inventory-report";

/** `meta.row_limit` on the 422 a too-large report answers with. */
export const INVENTORY_REPORT_ROW_LIMIT_META_KEY = "row_limit";
