import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017). The list row has no rendered subject or body. */
export type DeliveryLogRow = ApiSchemas["DeliveryLogRow"];
export type DeliveryLogRecord = ApiSchemas["DeliveryLog"];
export type DeliveryStatus = ApiSchemas["DeliveryStatusEnum"];
export type DeliverySummaryRow = ApiSchemas["DeliveryReportRow"];
export type DeliveryChannel = ApiSchemas["NotificationChannelEnum"];

/** What `:summary` may group by (`delivery/services/report.py`'s `GROUP_BY_FIELDS`). */
export type DeliveryGroupBy = "channel" | "status" | "provider";

/** The list's and the summary's filters. `createdFrom` is an inclusive ISO instant,
 * `createdBefore` an exclusive one. */
export interface DeliveryLogsFilters {
  channel?: DeliveryChannel;
  status?: DeliveryStatus;
  provider?: string;
  templateCode?: string;
  notificationId?: string;
  createdFrom?: string;
  createdBefore?: string;
}

export interface DeliveryLogsQuery extends DeliveryLogsFilters {
  ordering?: string;
  cursor?: string;
  pageSize?: number;
}
