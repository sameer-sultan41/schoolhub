import { z } from "zod";
import { OVERRIDE_REASON_MAX } from "./book-issues-constant";

/** The lending desk's schemas. */

export type IssueCopyFormMessages = Record<"dateRequired" | "reasonRequired", string>;

/** A scanned copy, and a due date with its reason or neither. */
export function createIssueCopyFormSchema(messages: IssueCopyFormMessages) {
  return z
    .object({
      code: z.string(),
      due_on: z.string(),
      override_reason: z.string().trim().max(OVERRIDE_REASON_MAX),
    })
    .superRefine(({ due_on, override_reason }, context) => {
      if (override_reason && !due_on) {
        context.addIssue({ code: "custom", path: ["due_on"], message: messages.dateRequired });
      }
      if (due_on && !override_reason) {
        context.addIssue({
          code: "custom",
          path: ["override_reason"],
          message: messages.reasonRequired,
        });
      }
    });
}

export function createReturnFormSchema(messages: { required: string }) {
  return z.object({ condition: z.string().min(1, messages.required) });
}

export type IssueCopyFormValues = z.infer<ReturnType<typeof createIssueCopyFormSchema>>;
export type ReturnFormValues = z.infer<ReturnType<typeof createReturnFormSchema>>;
