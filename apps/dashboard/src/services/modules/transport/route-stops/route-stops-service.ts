import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { RouteStopInput, RouteStopRecord, RouteStopUpdateInput } from "./route-stops-type";

/** A route's stops (`/routes/{id}/route-stops`), reached through `Services.routeStops.*`. Every
 * write needs `transport.route.update` on the route. */

/** Every stop, in order; the list is not paginated. */
export async function fetchRouteStops(routeId: string): Promise<RouteStopRecord[]> {
  const { data } = await apiClient.get<RouteStopRecord[]>(endpoints.routeStops.list(routeId));
  return data;
}

/** Adds a stop at the end of the route. */
export async function createRouteStop(
  routeId: string,
  input: RouteStopInput,
): Promise<RouteStopRecord> {
  const { data } = await apiClient.post<RouteStopRecord>(endpoints.routeStops.list(routeId), input);
  return data;
}

export async function updateRouteStop(
  routeId: string,
  stopId: string,
  input: RouteStopUpdateInput,
): Promise<RouteStopRecord> {
  const { data } = await apiClient.patch<RouteStopRecord>(
    endpoints.routeStops.detail(routeId, stopId),
    input,
  );
  return data;
}

export async function deleteRouteStop(routeId: string, stopId: string): Promise<void> {
  await apiClient.delete(endpoints.routeStops.detail(routeId, stopId));
}

/** Puts the stops in a new order: `stopIds` is every stop of the route, exactly once. */
export async function reorderRouteStops(
  routeId: string,
  stopIds: string[],
): Promise<RouteStopRecord[]> {
  const { data } = await apiClient.post<RouteStopRecord[]>(
    endpoints.transportRoutes.reorderStops(routeId),
    { stop_ids: stopIds },
  );
  return data;
}
