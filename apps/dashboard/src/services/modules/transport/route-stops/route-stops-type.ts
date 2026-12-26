import type { ApiSchemas } from "@schoolhub/api-client";

/** One stop of a route, in the order it is served. */
export type RouteStopRecord = ApiSchemas["RouteStop"];
/** A time out of order along the route: advice, never a refusal. */
export type RouteStopWarning = ApiSchemas["RouteStopWarningEnum"];

/** A create body. A new stop joins at the end; `:reorder-stops` moves it. */
export interface RouteStopInput {
  name: string;
  pickup_time: string | null;
  drop_time: string | null;
  latitude: string | null;
  longitude: string | null;
  fee_amount: string | null;
}

/** An edit body: only the fields that changed. */
export type RouteStopUpdateInput = Partial<RouteStopInput>;
