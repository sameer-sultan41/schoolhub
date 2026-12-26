import { z } from "zod";

import { isIsoDate } from "@/lib/helpers";
import { RETURN_CONDITIONS } from "./asset-assignments-constant";

/** The return form's messages, passed in translated. */
export type ReturnFormMessages = Record<"required" | "dateInvalid" | "future", string>;

export const RETURN_FORM_MESSAGE_KEYS: ReturnFormMessages = {
  required: "required",
  dateInvalid: "dateInvalid",
  future: "future",
};

/** The return form's schema. The condition starts unset, so that it is looked at. `today` is the
 * school's date; without it the server alone refuses a future date. */
export function createReturnFormSchema(messages: ReturnFormMessages, today: string | undefined) {
  return z.object({
    returned_on: z
      .string()
      .refine(isIsoDate, messages.dateInvalid)
      .refine((value) => today === undefined || value <= today, messages.future),
    condition: z
      .union([z.enum(RETURN_CONDITIONS), z.literal("")])
      // `: boolean` stops an inferred type guard from taking "" out of the form's values.
      .refine((value): boolean => value !== "", messages.required),
  });
}

export type ReturnFormValues = z.infer<ReturnType<typeof createReturnFormSchema>>;
