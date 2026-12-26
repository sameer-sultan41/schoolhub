import { changedFields } from "@/lib/helpers";
import { blankToNull } from "@/services/shared/transport";
import { TIME_INPUT_LENGTH } from "./route-stops-constant";
import type { RouteStopInput, RouteStopRecord, RouteStopUpdateInput } from "./route-stops-type";
import type { RouteStopFormValues } from "./route-stops.schema";

/** The route-stops module's pure helpers. */

/** `07:30:00` as a time input's `07:30`; `""` for no time. */
export function toTimeInput(value: string | null | undefined): string {
  return value?.slice(0, TIME_INPUT_LENGTH) ?? "";
}

export function routeStopToFormValues(record?: RouteStopRecord): RouteStopFormValues {
  return {
    name: record?.name ?? "",
    pickup_time: toTimeInput(record?.pickup_time),
    drop_time: toTimeInput(record?.drop_time),
    latitude: record?.latitude ?? "",
    longitude: record?.longitude ?? "",
    fee_amount: record?.fee_amount ?? "",
  };
}

/** A create's body. */
export function buildRouteStopInput(values: RouteStopFormValues): RouteStopInput {
  return {
    name: values.name,
    pickup_time: blankToNull(values.pickup_time),
    drop_time: blankToNull(values.drop_time),
    latitude: blankToNull(values.latitude),
    longitude: blankToNull(values.longitude),
    fee_amount: blankToNull(values.fee_amount),
  };
}

/** An edit's body: only what differs from `initial`, the values the form was filled from. */
export function buildRouteStopUpdate(
  values: RouteStopFormValues,
  initial: RouteStopFormValues,
): RouteStopUpdateInput {
  return changedFields(buildRouteStopInput(values), buildRouteStopInput(initial));
}
