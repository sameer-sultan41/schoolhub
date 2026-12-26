import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type { InventoryStockAuditStatus } from "./stock-audits-type";

/** The stock counts' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const STOCK_AUDITS_RESOURCE = "inventory-stock-audits";
export const STOCK_AUDIT_ITEMS_RESOURCE = "stock-audit-items";

/** Keyed so the compiler checks the set against the generated enum. */
const STOCK_AUDIT_STATUS_SET: Record<InventoryStockAuditStatus, true> = {
  counting: true,
  closed: true,
  canceled: true,
};
export const STOCK_AUDIT_STATUSES = Object.keys(
  STOCK_AUDIT_STATUS_SET,
) as InventoryStockAuditStatus[];

/** The most lines one save takes (`stock_audits/services.py` `MAX_LINES`). */
export const COUNT_LINES_MAX = 200;
/** The rows of the sheet drawn at once: a phone stays quick on a long one. */
export const COUNT_SHEET_PAGE_SIZE = 50;

/** Column id -> `StockAuditViewSet.ordering_fields`. */
export const STOCK_AUDITS_SORT_FIELD: Readonly<Record<string, string>> = {
  started_at: "started_at",
  closed_at: "closed_at",
};
export const STOCK_AUDITS_SORTABLE_IDS = Object.keys(STOCK_AUDITS_SORT_FIELD);
export const STOCK_AUDITS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "started_at", desc: true },
];
export const STOCK_AUDITS_ACTIONS_COLUMN_ID = "actions";

/** The list's URL filters (`useDataGridUrlState`). */
export const STOCK_AUDITS_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) =>
      value === FILTER_ALL || (STOCK_AUDIT_STATUSES as readonly string[]).includes(value),
  },
  campus: { default: "", isValid: isUuid },
};

/** The start form's fields a server error may name. */
export const STOCK_AUDIT_ERROR_FIELDS = ["campus_id", "asset_category_id"] as const;

/** The category picker's "every category" option: a `SelectItem` can't carry `""`. */
export const EVERY_CATEGORY_OPTION = "every";
