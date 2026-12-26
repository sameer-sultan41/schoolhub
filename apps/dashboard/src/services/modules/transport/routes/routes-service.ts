import { collectNumberedPages, fetchPage, MAX_PAGE_SIZE } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { TRANSPORT_STATUS_ACTIVE } from "@/services/modules/transport/drivers/drivers-constant";
import { TRANSPORT_OPTIONS_MAX_PAGES } from "@/services/shared/transport";
import { toRoutesQueryParams } from "./routes-helper";
import type {
  AllocateRouteInput,
  DelayReported,
  ReportDelayInput,
  RouteInput,
  RouteManifest,
  RouteRecord,
  RoutesQuery,
  RouteUpdateInput,
  TripShift,
} from "./routes-type";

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

/** Today's riders of one run, in stop order. The date is left out: only the server knows the
 * school's own today. */
export async function fetchManifest(id: string, shift: TripShift): Promise<RouteManifest> {
  const { data } = await apiClient.get<RouteManifest>(endpoints.transportRoutes.manifest(id), {
    query: { shift },
  });
  return data;
}

/** The same list as a PDF to print. */
export async function downloadManifest(id: string, shift: TripShift): Promise<Blob> {
  return apiClient.downloadBlob(endpoints.transportRoutes.manifest(id), {
    query: { shift, format: "pdf" },
  });
}

/** Tells the families of today's riders, once per `idempotencyKey`; answers how many ride. */
export async function reportDelay(
  id: string,
  input: ReportDelayInput,
  idempotencyKey: string,
): Promise<DelayReported> {
  const { data } = await apiClient.post<DelayReported>(
    endpoints.transportRoutes.reportDelay(id),
    input,
    { idempotencyKey },
  );
  return data;
}
