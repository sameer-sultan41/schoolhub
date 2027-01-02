import { z } from "zod";

import { isIsoDate } from "@/lib/helpers";
import { BULK_ASSIGN_MAX } from "./assignments-constant";

/** The messages the ride forms show, by the forms' own keys. */
export type RideFormMessages = Record<
  "required" | "studentRequired" | "tooMany" | "dateInvalid",
  string
>;

/** One form for assigning a student, changing their route and assigning many, with the API's
 * field names. A blank drop stop is the pickup stop. */
export function createRideFormSchema(messages: RideFormMessages) {
  return z.object({
    student_ids: z
      .array(z.string())
      .min(1, messages.studentRequired)
      .max(BULK_ASSIGN_MAX, messages.tooMany),
    route_id: z.string().min(1, messages.required),
    pickup_stop_id: z.string().min(1, messages.required),
    drop_stop_id: z.string(),
    academic_session_id: z.string().min(1, messages.required),
    start_date: z.string().refine(isIsoDate, messages.dateInvalid),
    replace: z.boolean(),
  });
}

export type RideFormValues = z.infer<ReturnType<typeof createRideFormSchema>>;

/** Copying a route's riders from one session to the next. */
export function createCopyRidersSchema(messages: Record<"required" | "dateInvalid", string>) {
  return z.object({
    source_session_id: z.string().min(1, messages.required),
    academic_session_id: z.string().min(1, messages.required),
    start_date: z.string().refine(isIsoDate, messages.dateInvalid),
  });
}

export type CopyRidersFormValues = z.infer<ReturnType<typeof createCopyRidersSchema>>;

/** The last day ridden. */
export function createEndRideSchema(messages: Record<"dateInvalid", string>) {
  return z.object({ end_date: z.string().refine(isIsoDate, messages.dateInvalid) });
}

export type EndRideFormValues = z.infer<ReturnType<typeof createEndRideSchema>>;
