import { z } from "zod";

import { Regex } from "@/lib/regex";
import { TRANSPORT_ACTIVE_STATUSES } from "@/services/modules/transport/drivers/drivers-constant";
import type { TransportActiveStatus } from "@/services/modules/transport/drivers/drivers-type";
import { isBlankOrMoney } from "@/services/shared/transport";
import {
  DELAY_MINUTES_MAX,
  DELAY_MINUTES_MIN,
  DELAY_REASONS,
  ROUTE_CODE_MAX,
  ROUTE_NAME_MAX,
  ROUTE_SHIFTS,
  TRIP_SHIFTS,
} from "./routes-constant";
import type { RouteShift, TripShift } from "./routes-type";

/** The messages the route form shows, by the form's own keys. */
export type RouteFormMessages = Record<"required" | "amountInvalid", string>;

/** The route form, with the API's field names. A blank campus shares the route. */
export function createRouteFormSchema(messages: RouteFormMessages) {
  return z.object({
    name: z.string().trim().min(1, messages.required).max(ROUTE_NAME_MAX),
    code: z.string().trim().max(ROUTE_CODE_MAX),
    campus_id: z.string(),
    shift: z.enum(ROUTE_SHIFTS as [RouteShift, ...RouteShift[]]),
    default_fee_amount: z.string().trim().refine(isBlankOrMoney, messages.amountInvalid),
    status: z.enum(
      TRANSPORT_ACTIVE_STATUSES as [TransportActiveStatus, ...TransportActiveStatus[]],
    ),
  });
}

export type RouteFormValues = z.infer<ReturnType<typeof createRouteFormSchema>>;

/** The allocate form: a slot's vehicle or transport record id, `""` for none. */
export const allocateRouteSchema = z.object({
  vehicle_id: z.string(),
  driver_id: z.string(),
  attendant_id: z.string(),
});

export type AllocateRouteFormValues = z.infer<typeof allocateRouteSchema>;

export type ReportDelayMessages = Record<"minutesInvalid" | "reasonRequired", string>;

export function createReportDelaySchema(messages: ReportDelayMessages) {
  return z.object({
    shift: z.enum(TRIP_SHIFTS as [TripShift, ...TripShift[]]),
    minutes: z
      .string()
      .trim()
      .refine(
        (value) =>
          Regex.POSITIVE_INTEGER.test(value) &&
          Number(value) >= DELAY_MINUTES_MIN &&
          Number(value) <= DELAY_MINUTES_MAX,
        messages.minutesInvalid,
      ),
    reason: z
      .string()
      .refine((value) => DELAY_REASONS.some((reason) => reason === value), messages.reasonRequired),
  });
}
export type ReportDelayFormValues = z.infer<ReturnType<typeof createReportDelaySchema>>;
