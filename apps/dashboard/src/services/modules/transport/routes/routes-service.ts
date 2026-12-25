import { collectNumberedPages, fetchPage, MAX_PAGE_SIZE } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { TRANSPORT_STATUS_ACTIVE } from "@/services/modules/transport/drivers/drivers-constant";
import { TRANSPORT_OPTIONS_MAX_PAGES } from "@/services/shared/transport";
import { toRoutesQueryParams } from "./routes-helper";
import type { AllocateRouteInput, RouteInput, RouteRecord, RoutesQuery } from "./routes-type";

/** The routes' API calls (`/routes`), reached through `Services.transportRoutes.*`. Without
 * `transport.route.update` the API returns only the routes the caller runs. */

export async function fetchRoutePage(query: RoutesQuery): Promise<Page<RouteRecord>> {
  return fetchPage<RouteRecord>(apiClient, endpoints.transportRoutes.list, {
    query: toRoutesQueryParams(query),
  });
}

/** Every active route: the only ones a student may be put on. */
export async function fetchActiveRoutes(): Promise<RouteRecord[]> {
  return collectNumberedPages<RouteRecord>(apiClient, endpoints.transportRoutes.list, {
    query: toRoutesQueryParams({ status: TRANSPORT_STATUS_ACTIVE, pageSize: MAX_PAGE_SIZE }),
    maxPages: TRANSPORT_OPTIONS_MAX_PAGES,
  });
}

export async function fetchRoute(id: string): Promise<RouteRecord> {
  const { data } = await apiClient.get<RouteRecord>(endpoints.transportRoutes.detail(id));
  return data;
}

export async function createRoute(input: RouteInput): Promise<RouteRecord> {
  const { data } = await apiClient.post<RouteRecord>(endpoints.transportRoutes.list, input);
  return data;
}

export async function updateRoute(id: string, input: RouteInput): Promise<RouteRecord> {
  const { data } = await apiClient.patch<RouteRecord>(endpoints.transportRoutes.detail(id), input);
  return data;
}

export async function deleteRoute(id: string): Promise<void> {
  await apiClient.delete(endpoints.transportRoutes.detail(id));
}

/** Sets the vehicle, driver and attendant; a refusal names the slot. */
export async function allocateRoute(id: string, input: AllocateRouteInput): Promise<RouteRecord> {
  const { data } = await apiClient.post<RouteRecord>(endpoints.transportRoutes.allocate(id), input);
  return data;
}
