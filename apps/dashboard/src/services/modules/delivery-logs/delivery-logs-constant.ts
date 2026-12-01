import { isIsoDate, isUuid } from "@/lib/helpers";
import { NOTIFICATION_CHANNELS } from "@/services/modules/notification-preferences/notification-preferences-constant";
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

/** Column id -> the `?ordering=` field `/delivery-logs` accepts. */
export const DELIVERY_LOGS_SORT_FIELD: Record<string, string> = {
  created_at: "created_at",
  last_attempt_at: "last_attempt_at",
};
export const DELIVERY_LOGS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "created_at", desc: true },
];

/** A template code or provider name as the server writes them (`attendance.absence-alert`, `ses`). */
const CODE_PATTERN = /^[a-z0-9_.-]+$/i;
const CHANNEL_VALUES: readonly string[] = NOTIFICATION_CHANNELS;

/** The directory's URL filters (`useDataGridUrlState`); `""` is no filter. Dates are `YYYY-MM-DD`
 * days in the viewer's time zone; `id` opens one delivery's sheet. */
export const DELIVERY_URL_FILTERS = {
  channel: { default: "", isValid: (value: string) => CHANNEL_VALUES.includes(value) },
  status: {
    default: "",
    isValid: (value: string) => DELIVERY_STATUSES.some((status) => status === value),
  },
  provider: { default: "", isValid: (value: string) => CODE_PATTERN.test(value) },
  template_code: { default: "", isValid: (value: string) => CODE_PATTERN.test(value) },
  notification_id: { default: "", isValid: (value: string) => isUuid(value) },
  from: { default: "", isValid: (value: string) => isIsoDate(value) },
  to: { default: "", isValid: (value: string) => isIsoDate(value) },
};
