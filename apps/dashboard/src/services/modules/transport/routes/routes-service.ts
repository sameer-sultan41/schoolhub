import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toRoutesQueryParams } from "./routes-helper";
import type {
  AllocateRouteInput,
  RouteInput,
  RouteRecord,
  RoutesQuery,
  RouteUpdateInput,
} from "./routes-type";

/** The routes' API calls (`/routes`), reached through `Services.transportRoutes.*`. Without
 * `transport.route.update` the API returns only the routes the caller runs. */

export async function fetchRoutePage(query: RoutesQuery): Promise<Page<RouteRecord>> {
  return fetchPage<RouteRecord>(apiClient, endpoints.transportRoutes.list, {
    query: toRoutesQueryParams(query),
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

export async function updateRoute(id: string, input: RouteUpdateInput): Promise<RouteRecord> {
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
