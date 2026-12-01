import type { DeliveryLogsQuery, DeliveryStatus } from "./delivery-logs-type";

/** The delivery logs module's constants. */

export const DELIVERY_LOGS_QUERY_MODULE = "delivery-logs";
export const DELIVERY_LOGS_LIST_RESOURCE = "list";
export const DELIVERY_LOG_DETAIL_RESOURCE = "detail";
export const DELIVERY_SUMMARY_RESOURCE = "summary";
export const DELIVERY_LOGS_PAGE_SIZE = 25;

/** Every status, keyed so the compiler checks the set against the generated enum (L32). */
const DELIVERY_STATUSES_SET: Record<DeliveryStatus, true> = {
  queued: true,
  sent: true,
  delivered: true,
  failed: true,
  bounced: true,
  skipped: true,
};
export const DELIVERY_STATUSES = Object.keys(DELIVERY_STATUSES_SET) as DeliveryStatus[];

/** camelCase filter key -> the list's and summary's query param (`delivery/filters.py`). */
export const DELIVERY_FILTER_FIELDS: ReadonlyArray<readonly [keyof DeliveryLogsQuery, string]> = [
  ["channel", "channel"],
  ["status", "status"],
  ["provider", "provider"],
  ["templateCode", "template_code"],
  ["notificationId", "notification_id"],
  ["createdFrom", "created_at__gte"],
  ["createdTo", "created_at__lte"],
];

/** The list's paging and sort params, on top of the filters. */
export const DELIVERY_PAGING_FIELDS: ReadonlyArray<readonly [keyof DeliveryLogsQuery, string]> = [
  ["ordering", "ordering"],
  ["cursor", "cursor"],
  ["pageSize", "page_size"],
];
