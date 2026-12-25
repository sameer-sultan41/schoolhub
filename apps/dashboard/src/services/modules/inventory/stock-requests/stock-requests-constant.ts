import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type { StockRequestStatus } from "./stock-requests-type";

/** The stock requests' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const STOCK_REQUESTS_RESOURCE = "stock-requests";
export const MY_STOCK_REQUESTS_RESOURCE = "my-stock-requests";
export const OWN_REQUESTER_RESOURCE = "own-stock-requester";
export const STOCK_CATALOG_RESOURCE = "stock-catalog";
export const STOCK_CATALOG_CAMPUSES_RESOURCE = "stock-catalog-campuses";

/** Keyed so the compiler checks the set against the generated enum. */
const STOCK_REQUEST_STATUS_SET: Record<StockRequestStatus, true> = {
  submitted: true,
  approved: true,
  rejected: true,
  partially_issued: true,
  issued: true,
  canceled: true,
};
export const STOCK_REQUEST_STATUSES = Object.keys(STOCK_REQUEST_STATUS_SET) as StockRequestStatus[];

/** The API's own limits (`stock_requests/serializers.py`, `MAX_LINES`). */
export const STOCK_REQUEST_LINES_MAX = 100;
export const STOCK_REQUEST_PURPOSE_MAX = 500;
export const STOCK_REQUEST_NOTE_MAX = 500;

/** The catalog matches one search shows. */
export const STOCK_CATALOG_PAGE_SIZE = 20;

/** Column id -> `StockRequestViewSet.ordering_fields`. */
export const STOCK_REQUESTS_SORT_FIELD: Readonly<Record<string, string>> = {
  created_at: "created_at",
  needed_by: "needed_by",
};
export const STOCK_REQUESTS_SORTABLE_IDS = Object.keys(STOCK_REQUESTS_SORT_FIELD);
/** The API's own default order. */
export const STOCK_REQUESTS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "created_at", desc: true },
];
export const STOCK_REQUESTS_ACTIONS_COLUMN_ID = "actions";

const STATUS_FILTER = {
  default: FILTER_ALL,
  isValid: (value: string) =>
    value === FILTER_ALL || (STOCK_REQUEST_STATUSES as readonly string[]).includes(value),
};

/** The keepers' and approvers' list's URL filters (`useDataGridUrlState`). */
export const STOCK_REQUESTS_URL_FILTERS = {
  status: STATUS_FILTER,
  campus: { default: "", isValid: isUuid },
};
export const MY_STOCK_REQUESTS_URL_FILTERS = { status: STATUS_FILTER };

/** The request form's fixed fields a server error may name; each line adds its quantity. */
export const STOCK_REQUEST_ERROR_FIELDS = ["campus_id", "needed_by", "purpose", "items"] as const;
