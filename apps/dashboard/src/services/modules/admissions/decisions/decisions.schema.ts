import { GENDER_VALUES, RELATIONSHIP_VALUES } from "@schoolhub/types";
import { z } from "zod";

import {
  DECISION_COMMENT_MAX,
  DECISION_OUTCOMES,
  DECISION_REASON_MAX,
  NEW_GUARDIAN_CHOICE,
} from "./decisions-constant";

/** The decision forms' messages, passed in translated. */
export type DecisionFormMessages = Record<"required" | "tooLong" | "emailInvalid", string>;

export const DECISION_FORM_MESSAGE_KEYS: DecisionFormMessages = {
  required: "required",
  tooLong: "tooLong",
  emailInvalid: "emailInvalid",
};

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

/** Approving: the seat override reason is asked only once the API reports the target exceeded
 * (`required` then), and is blank otherwise. */
export function createApproveDecisionSchema(
  messages: DecisionFormMessages,
  { reasonRequired }: { reasonRequired: boolean },
) {
  return z.object({
    seat_override_reason: reasonRequired
      ? z.string().trim().min(1, messages.required).max(DECISION_REASON_MAX, messages.tooLong)
      : z.string().trim().max(DECISION_REASON_MAX, messages.tooLong),
  });
}
export type ApproveDecisionValues = z.infer<ReturnType<typeof createApproveDecisionSchema>>;

/** Returning a decision to its drafter needs a comment (`ReturnDecision.comment`). */
export function createReturnDecisionSchema(messages: DecisionFormMessages) {
  return z.object({
    comment: z
      .string()
      .trim()
      .min(1, messages.required)
      .max(DECISION_COMMENT_MAX, messages.tooLong),
  });
}
export type ReturnDecisionValues = z.infer<ReturnType<typeof createReturnDecisionSchema>>;

/**
 * Enrolling: the student's name, gender, section and admission date, the guardian (an existing
 * one or a new one, never defaulted: `guardian_choice` is a candidate's id or
 * `NEW_GUARDIAN_CHOICE`), their relationship, and the campus when neither the application nor
 * the campaign fixes one.
 */
export function createEnrollSchema(
  messages: DecisionFormMessages,
  { campusRequired }: { campusRequired: boolean },
) {
  const text = z.string().trim();
  return z
    .object({
      first_name: text.min(1, messages.required),
      last_name: text.min(1, messages.required),
      gender: z
        .string()
        .refine((v) => (GENDER_VALUES as readonly string[]).includes(v), messages.required),
      campus_id: campusRequired ? z.string().min(1, messages.required) : z.string(),
      section_id: z.string().min(1, messages.required),
      admission_date: z.string().min(1, messages.required),
      roll_number: text,
      guardian_choice: z.string().min(1, messages.required),
      relationship: z
        .string()
        .refine((v) => (RELATIONSHIP_VALUES as readonly string[]).includes(v), messages.required),
      new_guardian_first_name: text,
      new_guardian_last_name: text,
      new_guardian_phone: text,
      new_guardian_email: text.refine(
        (v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
        messages.emailInvalid,
      ),
      duplicate_override_reason: text,
    })
    .superRefine((values, ctx) => {
      if (values.guardian_choice !== NEW_GUARDIAN_CHOICE) return;
      for (const field of [
        "new_guardian_first_name",
        "new_guardian_last_name",
        "new_guardian_phone",
      ] as const) {
        if (values[field] === "")
          ctx.addIssue({ code: "custom", path: [field], message: messages.required });
      }
    });
}
export type EnrollValues = z.infer<ReturnType<typeof createEnrollSchema>>;
