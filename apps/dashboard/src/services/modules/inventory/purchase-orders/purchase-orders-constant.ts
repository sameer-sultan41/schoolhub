import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type { PurchaseOrderStatus } from "./purchase-orders-type";

/** The purchase orders' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const PURCHASE_ORDERS_RESOURCE = "purchase-orders";
export const PURCHASE_ORDER_MATCH_RESOURCE = "purchase-order-match";
export const PURCHASE_RECEIPTS_RESOURCE = "purchase-receipts";
/** The active stock items of a campus, as an order line's picker reads them. */
export const ORDERABLE_STOCK_RESOURCE = "orderable-stock-items";

/** Every status, keyed so the compiler checks the set against the generated enum. */
const PURCHASE_ORDER_STATUS_SET: Record<PurchaseOrderStatus, true> = {
  draft: true,
  pending_approval: true,
  approved: true,
  ordered: true,
  partially_received: true,
  received: true,
  closed_short: true,
  canceled: true,
};
export const PURCHASE_ORDER_STATUSES = Object.keys(
  PURCHASE_ORDER_STATUS_SET,
) as PurchaseOrderStatus[];
export const PURCHASE_ORDER_PENDING: PurchaseOrderStatus = "pending_approval";

/** The API's own limits (`purchase_orders/serializers.py`, `services/drafts.py`, `receiving.py`). */
export const PURCHASE_ORDER_LINES_MAX = 100;
export const ASSET_LINE_QUANTITY_MAX = 200;
export const RECEIPT_ASSETS_MAX = 500;
export const PURCHASE_ORDER_NOTES_MAX = 2000;
export const PURCHASE_LINE_DESCRIPTION_MAX = 200;
export const PURCHASE_ORDER_REASON_MAX = 500;
export const DELIVERY_NOTE_NO_MAX = 50;

/** Column id -> `PurchaseOrderViewSet.ordering_fields`. */
export const PURCHASE_ORDERS_SORT_FIELD: Readonly<Record<string, string>> = {
  po_no: "po_no",
  expected_date: "expected_date",
  total_amount: "total_amount",
  created_at: "created_at",
};
export const PURCHASE_ORDERS_SORTABLE_IDS = Object.keys(PURCHASE_ORDERS_SORT_FIELD);
/** The API's own default order. */
export const PURCHASE_ORDERS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "created_at", desc: true },
];
/** The list has no row actions: a row links to its order. */
export const PURCHASE_ORDERS_ACTIONS_COLUMN_ID = "actions";

const STATUS_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...PURCHASE_ORDER_STATUSES];
const ID_FILTER = { default: "", isValid: isUuid };

/** The list's URL filters (`useDataGridUrlState`). */
export const PURCHASE_ORDERS_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) => STATUS_FILTER_VALUES.includes(value),
  },
  supplier: ID_FILTER,
  campus: ID_FILTER,
};

/** The order form's fields a server error may name; each line adds its own (`orderErrorFields`). */
export const PURCHASE_ORDER_ERROR_FIELDS = [
  "supplier_id",
  "campus_id",
  "expected_date",
  "tax_amount",
  "notes",
] as const;
