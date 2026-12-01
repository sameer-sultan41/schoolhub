import type { QueryParams } from "@schoolhub/api-client";
import { copyMappedFields } from "@/lib/helpers";
import { DELIVERY_FILTER_FIELDS, DELIVERY_PAGING_FIELDS } from "./delivery-logs-constant";
import type { DeliveryLogsFilters, DeliveryLogsQuery } from "./delivery-logs-type";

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
