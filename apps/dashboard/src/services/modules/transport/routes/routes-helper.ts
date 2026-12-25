import type { QueryParams } from "@schoolhub/api-client";

import { changedFields, copyMappedFields } from "@/lib/helpers";
import {
  TRANSPORT_ACTIVE_STATUSES,
  TRANSPORT_STATUS_ACTIVE,
} from "@/services/modules/transport/drivers/drivers-constant";
import { blankToNull, enumFilter } from "@/services/shared/transport";
import {
  ALLOCATE_ERROR_FIELDS,
  DEFAULT_ROUTE_SHIFT,
  ROUTE_SHIFTS,
  ROUTES_QUERY_FIELDS,
} from "./routes-constant";
import type {
  AllocateRouteInput,
  RouteInput,
  RouteRecord,
  RoutesQuery,
  RouteUpdateInput,
} from "./routes-type";
import type { AllocateRouteFormValues, RouteFormValues } from "./routes.schema";

/** The routes module's pure helpers. */

/** The list's query string: only the filters given are sent. */
export function toRoutesQueryParams(query: RoutesQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    ROUTES_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}

/** The URL's filter values as the query's. */
export function toRouteFilters(filters: { status: string; shift: string; campus: string }) {
  return {
    status: enumFilter(TRANSPORT_ACTIVE_STATUSES, filters.status),
    shift: enumFilter(ROUTE_SHIFTS, filters.shift),
    campusId: filters.campus || undefined,
  };
}

/** The form's starting values: the record's, or a new active route for both runs. */
export function routeToFormValues(record?: RouteRecord): RouteFormValues {
  return {
    name: record?.name ?? "",
    code: record?.code ?? "",
    campus_id: record?.campus_id ?? "",
    shift: record?.shift ?? DEFAULT_ROUTE_SHIFT,
    default_fee_amount: record?.default_fee_amount ?? "",
    status: record?.status ?? TRANSPORT_STATUS_ACTIVE,
  };
}

/** A create's body. */
export function buildRouteInput(values: RouteFormValues): RouteInput {
  return {
    ...values,
    campus_id: blankToNull(values.campus_id),
    default_fee_amount: blankToNull(values.default_fee_amount),
  };
}

/** An edit's body: only what differs from `initial`, the values the form was filled from. */
export function buildRouteUpdate(
  values: RouteFormValues,
  initial: RouteFormValues,
): RouteUpdateInput {
  return changedFields(buildRouteInput(values), buildRouteInput(initial));
}

export function routeToAllocateValues(route: RouteRecord): AllocateRouteFormValues {
  return {
    vehicle_id: route.vehicle_id ?? "",
    driver_id: route.driver_id ?? "",
    attendant_id: route.attendant_id ?? "",
  };
}

/** Only the slots that differ from `route`, null for a cleared one: the server checks every slot
 * it is sent, so an untouched one must not be able to refuse the save. */
export function buildAllocateInput(
  values: AllocateRouteFormValues,
  route: RouteRecord,
): AllocateRouteInput {
  const input: AllocateRouteInput = {};
  for (const slot of ALLOCATE_ERROR_FIELDS) {
    const next = blankToNull(values[slot]);
    if (next !== route[slot]) input[slot] = next;
  }
  return input;
}
