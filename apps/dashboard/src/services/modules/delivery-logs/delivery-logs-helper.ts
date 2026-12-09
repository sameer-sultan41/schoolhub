import type { QueryParams } from "@schoolhub/api-client";
import { copyMappedFields, localMidnight } from "@/lib/helpers";
import { NOTIFICATION_CHANNELS } from "@/services/modules/notification-preferences/notification-preferences-constant";
import {
  DELIVERY_FILTER_FIELDS,
  DELIVERY_PAGING_FIELDS,
  DELIVERY_STATUSES,
} from "./delivery-logs-constant";
import type {
  DeliveryChannel,
  DeliveryLogsFilters,
  DeliveryLogsQuery,
  DeliveryStatus,
} from "./delivery-logs-type";

/** The delivery logs module's pure helpers. */

const isSet = (value: unknown) => value !== undefined && value !== "";

/** The summary's query string: the filters only, those given. */
export function toDeliveryFilterParams(filters: DeliveryLogsFilters): QueryParams {
  const params: Record<string, unknown> = {};
  const query: DeliveryLogsQuery = filters;
  copyMappedFields(query, DELIVERY_FILTER_FIELDS, isSet, params);
  return params as QueryParams;
}

/** The list's query string: the filters plus sort and paging, those given. */
export function toDeliveryLogsQueryParams(query: DeliveryLogsQuery): QueryParams {
  const params: Record<string, unknown> = { ...toDeliveryFilterParams(query) };
  copyMappedFields(query, DELIVERY_PAGING_FIELDS, isSet, params);
  return params as QueryParams;
}

/** The directory's URL filter values (raw strings, `""` for none) -> the API's filters. */
export function toDeliveryFilters(values: {
  channel: string;
  status: string;
  provider: string;
  template_code: string;
  notification_id: string;
  from: string;
  to: string;
}): DeliveryLogsFilters {
  const channel: DeliveryChannel | undefined = NOTIFICATION_CHANNELS.find(
    (value) => value === values.channel,
  );
  const status: DeliveryStatus | undefined = DELIVERY_STATUSES.find(
    (value) => value === values.status,
  );
  return {
    channel,
    status,
    provider: values.provider || undefined,
    templateCode: values.template_code || undefined,
    notificationId: values.notification_id || undefined,
    createdFrom: values.from ? localMidnight(values.from) : undefined,
    // The next day's start, exclusive: a row late on the last day is still in (L60).
    createdBefore: values.to ? localMidnight(values.to, 1) : undefined,
  };
}
