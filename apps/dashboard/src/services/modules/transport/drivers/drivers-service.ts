import { collectNumberedPages, fetchPage, MAX_PAGE_SIZE } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { TRANSPORT_OPTIONS_MAX_PAGES } from "@/services/shared/transport";
import { TRANSPORT_STATUS_ACTIVE } from "./drivers-constant";
import { toDriversQueryParams } from "./drivers-helper";
import type {
  DriverCreateInput,
  DriverRecord,
  DriversQuery,
  DriverUpdateInput,
} from "./drivers-type";

/** The transport staff's API calls (`/drivers`), reached through `Services.drivers.*`. A record
 * is never deleted, only made inactive. */

export async function fetchDriverPage(query: DriversQuery): Promise<Page<DriverRecord>> {
  return fetchPage<DriverRecord>(apiClient, endpoints.drivers.list, {
    query: toDriversQueryParams(query),
  });
}

/** Every active transport record, whatever its role. */
export async function fetchActiveDrivers(): Promise<DriverRecord[]> {
  return collectNumberedPages<DriverRecord>(apiClient, endpoints.drivers.list, {
    query: toDriversQueryParams({ status: TRANSPORT_STATUS_ACTIVE, pageSize: MAX_PAGE_SIZE }),
    maxPages: TRANSPORT_OPTIONS_MAX_PAGES,
  });
}

export async function createDriver(input: DriverCreateInput): Promise<DriverRecord> {
  const { data } = await apiClient.post<DriverRecord>(endpoints.drivers.list, input);
  return data;
}

export async function updateDriver(id: string, input: DriverUpdateInput): Promise<DriverRecord> {
  const { data } = await apiClient.patch<DriverRecord>(endpoints.drivers.detail(id), input);
  return data;
}
