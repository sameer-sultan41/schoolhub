import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type { StockAdjustmentKind, StockAdjustmentStatus } from "./stock-adjustments-type";

/** The stock adjustments' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const STOCK_ADJUSTMENTS_RESOURCE = "stock-adjustments";
export const ADJUSTABLE_ITEMS_RESOURCE = "adjustable-stock-items";

/** Keyed so the compiler checks the sets against the generated enums. */
const ADJUSTMENT_STATUS_SET: Record<StockAdjustmentStatus, true> = {
  pending: true,
  approved: true,
  rejected: true,
};
export const ADJUSTMENT_STATUSES = Object.keys(ADJUSTMENT_STATUS_SET) as StockAdjustmentStatus[];

const ADJUSTMENT_KIND_SET: Record<StockAdjustmentKind, true> = {
  adjustment: true,
  write_off: true,
};
export const ADJUSTMENT_KINDS = Object.keys(ADJUSTMENT_KIND_SET) as StockAdjustmentKind[];

/** What the form offers: an amount is always typed as positive, and this gives it its sign. */
export const ADJUSTMENT_CHANGES = ["increase", "decrease", "write_off"] as const;
export type AdjustmentChange = (typeof ADJUSTMENT_CHANGES)[number];

/** The API's own limits (`stock_adjustments/serializers.py`). */
export const ADJUSTMENT_REASON_MAX = 500;
export const ADJUSTMENT_NOTE_MAX = 500;

/** The stock items one search shows. */
export const ADJUSTABLE_ITEMS_PAGE_SIZE = 20;
/** One item's pending adjustments read for a decision: the API's largest page. */
export const PENDING_ADJUSTMENTS_MAX = 100;

/** Column id -> `StockAdjustmentViewSet.ordering_fields`. */
export const ADJUSTMENTS_SORT_FIELD: Readonly<Record<string, string>> = {
  created_at: "created_at",
  decided_at: "decided_at",
};
export const ADJUSTMENTS_SORTABLE_IDS = Object.keys(ADJUSTMENTS_SORT_FIELD);
export const ADJUSTMENTS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "created_at", desc: true },
];
export const ADJUSTMENTS_ACTIONS_COLUMN_ID = "actions";

const ID_FILTER = { default: "", isValid: isUuid };
const oneOf = (values: readonly string[]) => ({
  default: FILTER_ALL,
  isValid: (value: string) => value === FILTER_ALL || values.includes(value),
});

/** The list's URL filters (`useDataGridUrlState`). `audit` is one stock count's differences. */
export const ADJUSTMENTS_URL_FILTERS = {
  status: oneOf(ADJUSTMENT_STATUSES),
  kind: oneOf(ADJUSTMENT_KINDS),
  campus: ID_FILTER,
  audit: ID_FILTER,
};

/** The form fields a server error may name, once `mapAdjustmentErrors` has renamed them. */
export const ADJUSTMENT_ERROR_FIELDS = ["stock_item_id", "change", "quantity", "reason"] as const;
