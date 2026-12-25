import { z } from "zod";
import { isWholeNumberInRange } from "@/lib/helpers";
import { MEMBER_LIMIT_BOUNDS, type MemberLimit } from "./members-constant";

/** The member forms' schemas, with the API's own field names. A limit stays the typed string. */

export interface MemberFormMessages {
  required: string;
  wholeNumber: (bounds: { min: number; max: number }) => string;
}

const limitField = (messages: MemberFormMessages, name: MemberLimit, blankAllowed: boolean) => {
  const { min, max } = MEMBER_LIMIT_BOUNDS[name];
  return z
    .string()
    .trim()
    .refine(
      (value) => (blankAllowed && value === "") || isWholeNumberInRange(value, min, max),
      messages.wholeNumber({ min, max }),
    );
};

/** A new member: a student record or a staff account, and limits that may be left blank. */
export function createMemberFormSchema(messages: MemberFormMessages) {
  return z
    .object({
      member_type: z.enum(["student", "staff"]),
      student_id: z.string(),
      user_id: z.string(),
      max_books: limitField(messages, "max_books", true),
      max_loan_days: limitField(messages, "max_loan_days", true),
    })
    .superRefine((values, context) => {
      const person = values.member_type === "student" ? "student_id" : "user_id";
      if (!values[person]) {
        context.addIssue({ code: "custom", path: [person], message: messages.required });
      }
    });
}

export function createMemberLimitsFormSchema(messages: MemberFormMessages) {
  return z.object({
    max_books: limitField(messages, "max_books", false),
    max_loan_days: limitField(messages, "max_loan_days", false),
  });
}

export type MemberFormValues = z.infer<ReturnType<typeof createMemberFormSchema>>;
export type MemberLimitsFormValues = z.infer<ReturnType<typeof createMemberLimitsFormSchema>>;
