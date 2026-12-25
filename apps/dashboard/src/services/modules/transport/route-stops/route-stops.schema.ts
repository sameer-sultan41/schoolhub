import { z } from "zod";

import { Regex } from "@/lib/regex";
import { isBlankOrMoney } from "@/services/shared/transport";
import { LATITUDE_LIMIT, LONGITUDE_LIMIT, ROUTE_STOP_NAME_MAX } from "./route-stops-constant";

/** The messages the stop form shows, by the form's own keys. */
export type RouteStopFormMessages = Record<
  "required" | "amountInvalid" | "latitudeInvalid" | "longitudeInvalid",
  string
>;

const isCoordinate = (value: string, limit: number) =>
  value === "" || (Regex.COORDINATE.test(value) && Math.abs(Number(value)) <= limit);

/** The stop form, with the API's field names. Times out of order are the server's warning, not a
 * refusal, so nothing here compares them. */
export function createRouteStopFormSchema(messages: RouteStopFormMessages) {
  return z.object({
    name: z.string().trim().min(1, messages.required).max(ROUTE_STOP_NAME_MAX),
    pickup_time: z.string(),
    drop_time: z.string(),
    latitude: z
      .string()
      .trim()
      .refine((value) => isCoordinate(value, LATITUDE_LIMIT), messages.latitudeInvalid),
    longitude: z
      .string()
      .trim()
      .refine((value) => isCoordinate(value, LONGITUDE_LIMIT), messages.longitudeInvalid),
    fee_amount: z.string().trim().refine(isBlankOrMoney, messages.amountInvalid),
  });
}

export type RouteStopFormValues = z.infer<ReturnType<typeof createRouteStopFormSchema>>;
