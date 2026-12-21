import { z } from "zod";

import { Regex } from "@/lib/regex";
import { LEAVE_APPLIES_TO, LEAVE_TYPE_CODE_MAX, LEAVE_TYPE_NAME_MAX } from "./leave-types-constant";
import type { LeaveAppliesTo } from "./leave-types-type";

/** The messages the leave type form shows, by the form's own keys. */
export type LeaveTypeFormMessages = Record<"required" | "wholeNumberInvalid", string>;

/** The leave type form, with the API's field names. A blank longest run means "no limit". */
export function createLeaveTypeFormSchema(messages: LeaveTypeFormMessages) {
  return z.object({
    name: z.string().trim().min(1, messages.required).max(LEAVE_TYPE_NAME_MAX),
    code: z.string().trim().min(1, messages.required).max(LEAVE_TYPE_CODE_MAX),
    applies_to: z.enum(LEAVE_APPLIES_TO as [LeaveAppliesTo, ...LeaveAppliesTo[]]),
    is_paid: z.boolean(),
    requires_attachment: z.boolean(),
    max_consecutive_days: z
      .string()
      .trim()
      .refine((value) => value === "" || Regex.POSITIVE_INTEGER.test(value), {
        message: messages.wholeNumberInvalid,
      }),
    is_active: z.boolean(),
  });
}

export type LeaveTypeFormValues = z.infer<ReturnType<typeof createLeaveTypeFormSchema>>;
