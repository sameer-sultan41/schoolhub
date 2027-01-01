import type { ApiSchemas } from "@schoolhub/api-client";

import type { TransportActiveStatus } from "@/services/modules/transport/drivers/drivers-type";

/** One route, with its allocated vehicle and crew and why it cannot run today. */
export type RouteRecord = ApiSchemas["Route"];
export type RouteShift = ApiSchemas["RouteShiftEnum"];
/** Why a route cannot run today as allocated. */
export type RouteUncoveredReason = ApiSchemas["RouteUncoveredReasonEnum"];
/** An expired paper of the route's vehicle, which does not stop the route. */
export type RouteWarning = ApiSchemas["RouteWarningEnum"];

/** One page of routes, narrowed by search and filters. */
export type RoutesQuery = {
  page?: number;
  pageSize?: number;
  ordering?: string;
  search?: string;
  status?: TransportActiveStatus;
  shift?: RouteShift;
  campusId?: string;
};

/** A create body. The code is `""` when empty; a null campus shares the route. */
export interface RouteInput {
  name: string;
  code: string;
  campus_id: string | null;
  shift: RouteShift;
  default_fee_amount: string | null;
  status: TransportActiveStatus;
}

/** An edit body: only the fields that changed. */
export type RouteUpdateInput = Partial<RouteInput>;

/** `:allocate`: null clears a slot, one left out stays as it is. */
export type AllocateRouteInput = ApiSchemas["AllocateRoute"];

/** One run of a route on a day. */
export type TripShift = ApiSchemas["TripShiftEnum"];
export type RouteManifest = ApiSchemas["Manifest"];
export type RouteDelayReason = ApiSchemas["RouteDelayReasonEnum"];
export type ReportDelayInput = ApiSchemas["ReportDelay"];
export type DelayReported = ApiSchemas["DelayReported"];
