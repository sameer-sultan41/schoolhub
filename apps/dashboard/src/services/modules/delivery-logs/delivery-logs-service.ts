import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toDeliveryFilterParams, toDeliveryLogsQueryParams } from "./delivery-logs-helper";
import type {
  DeliveryGroupBy,
  DeliveryLogRecord,
  DeliveryLogRow,
  DeliveryLogsFilters,
  DeliveryLogsQuery,
  DeliverySummaryRow,
} from "./delivery-logs-type";

/** The delivery log calls (`/delivery-logs`, read-only), reached through
 * `Services.deliveryLogs.*`. */

export async function listDeliveryLogs(
  query: DeliveryLogsQuery = {},
): Promise<Page<DeliveryLogRow>> {
  return fetchPage<DeliveryLogRow>(apiClient, endpoints.deliveryLogs.list, {
    query: toDeliveryLogsQueryParams(query),
  });
}

/** One full row, rendered subject and body included. */
export async function fetchDeliveryLog(id: string): Promise<DeliveryLogRecord> {
  const { data } = await apiClient.get<DeliveryLogRecord>(endpoints.deliveryLogs.detail(id));
  return data;
}

/** Counts per `groupBy` value over the same filters as the list. */
export async function fetchDeliverySummary(
  filters: DeliveryLogsFilters,
  groupBy: DeliveryGroupBy,
): Promise<DeliverySummaryRow[]> {
  const { data } = await apiClient.get<DeliverySummaryRow[]>(endpoints.deliveryLogs.summary, {
    query: { ...toDeliveryFilterParams(filters), group_by: groupBy },
  });
  return data;
}
