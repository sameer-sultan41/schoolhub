import { z } from "zod";

import { DECISION_OUTCOMES } from "./decisions-constant";

/** The decision forms' messages, passed in translated. */
export type DecisionFormMessages = Record<"required", string>;

export const DECISION_FORM_MESSAGE_KEYS: DecisionFormMessages = { required: "required" };

/** Drafting a decision: an outcome, a reason (the API allows it blank) and, for an acceptance,
 * when the offer lapses (`datetime-local`, `""` for none). */
export function createDraftDecisionSchema(messages: DecisionFormMessages) {
  return z.object({
    decision: z
      .string()
      .refine(
        (value) => (DECISION_OUTCOMES as readonly string[]).includes(value),
        messages.required,
      ),
    reason: z.string().trim(),
    offer_expires_at: z.string(),
  });
}

export const draftDecisionSchema = createDraftDecisionSchema(DECISION_FORM_MESSAGE_KEYS);
export type DraftDecisionValues = z.infer<typeof draftDecisionSchema>;
