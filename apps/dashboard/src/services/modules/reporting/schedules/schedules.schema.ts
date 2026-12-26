import { z } from "zod";
import { Regex } from "@/lib/regex";
import { SCHEDULE_FREQUENCIES } from "./schedules-constant";

/** The schedule form's schema. Numbers are kept as text, as their selects hold them. */

export type ScheduleFormMessages = Record<"required" | "quarterHour" | "recipients", string>;

export function createScheduleFormSchema(messages: ScheduleFormMessages) {
  return z.object({
    frequency: z.enum(SCHEDULE_FREQUENCIES),
    time: z.string().min(1, messages.required).regex(Regex.QUARTER_HOUR, messages.quarterHour),
    /** Read only when the report goes out weekly. */
    weekday: z.string(),
    /** Read only when the report goes out monthly. */
    day: z.string(),
    format: z.string().min(1, messages.required),
    recipients: z
      .array(
        z.object({
          kind: z.enum(["user", "role"]),
          id: z.string(),
          /** `null` for one that is no longer available. */
          name: z.string().nullable(),
        }),
      )
      .min(1, messages.recipients),
  });
}

export type ScheduleFormValues = z.infer<ReturnType<typeof createScheduleFormSchema>>;
export type ScheduleRecipient = ScheduleFormValues["recipients"][number];
