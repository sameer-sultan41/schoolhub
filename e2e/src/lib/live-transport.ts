import type { ApiClient, ApiSchemas } from "@schoolhub/api-client";
import { E2E_TRANSPORT_STOP } from "@/lib/seed-constants";

/** What the live transport specs share: the seeded routes, and putting a student on one. */

export type LiveRoute = ApiSchemas["Route"];
export type LiveRide = ApiSchemas["TransportAssignment"];

/** A seeded route (`seed_e2e_transport`), by name: ids differ per seed run. */
export async function seededRoute(client: ApiClient, name: string): Promise<LiveRoute> {
  const listed = await client.get<LiveRoute[]>("/routes", { query: { search: name } });
  const route = listed.data.find((row) => row.name === name);
  if (!route) throw new Error(`${name} is missing — run manage.py seed_e2e_data`);
  return route;
}

/** Puts an enrolled student on the route from the first day of their session. */
export async function assignRide(
  admin: ApiClient,
  scope: { studentId: string; sessionId: string; sessionStart: string },
  route: LiveRoute,
): Promise<LiveRide> {
  const stops = await admin.get<ApiSchemas["RouteStop"][]>(`/routes/${route.id}/route-stops`);
  const stop = stops.data.find((row) => row.name === E2E_TRANSPORT_STOP);
  if (!stop) throw new Error(`${route.name} has no stop — run manage.py seed_e2e_data`);
  const assigned = await admin.post<LiveRide>(`/students/${scope.studentId}:assign-transport`, {
    route_id: route.id,
    pickup_stop_id: stop.id,
    academic_session_id: scope.sessionId,
    start_date: scope.sessionStart,
  });
  return assigned.data;
}
