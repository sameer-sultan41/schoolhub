import { z } from "zod";

import { LATE_REGISTER_REASON_MAX_LENGTH } from "./late-registers-constant";

/** The send-for-approval form: why the register is late, under the API's own field name. */
export function createLateRegisterFormSchema(messages: {
  reasonRequired: string;
  reasonTooLong: string;
}) {
  return z.object({
    reason: z
      .string()
      .trim()
      .min(1, messages.reasonRequired)
      .max(LATE_REGISTER_REASON_MAX_LENGTH, messages.reasonTooLong),
  });
}

export type LateRegisterFormValues = z.infer<ReturnType<typeof createLateRegisterFormSchema>>;
