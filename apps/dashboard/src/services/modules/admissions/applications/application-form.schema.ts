import { z } from "zod";

import { Regex } from "@/lib/regex";
import {
  FORM_ANSWER_FALSE,
  FORM_ANSWER_TRUE,
  TEXT_ANSWER_MAX,
  TEXTAREA_ANSWER_MAX,
  type FormSchemaField,
} from "@/services/shared/admissions-form";
import {
  APPLICATION_EMAIL_MAX,
  APPLICATION_NAME_MAX,
  APPLICATION_PHONE_MAX,
} from "./applications-constant";

/** The form's messages, passed in translated. */
export type ApplicationEntryMessages = Record<
  "required" | "tooLong" | "emailInvalid" | "numberInvalid" | "dateInvalid" | "optionInvalid",
  string
>;

export interface ApplicationFormRules {
  /** A school-wide campaign leaves the application's campus to pick. */
  needsCampus: boolean;
  /** The campaign's questions to check: none for an edit that changed no answer, as the API
   * then keeps the stored ones unchecked. */
  fields: readonly FormSchemaField[];
  /** A draft may leave a required question blank; a submitted application may not. */
  answersRequired: boolean;
}

/** Why `text` does not answer `field` (`_check_answer`, `apps/admissions/form_schema.py`). */
function answerProblem(
  field: FormSchemaField,
  text: string,
  messages: ApplicationEntryMessages,
  isRequired: boolean,
): string | undefined {
  if (text === "") return isRequired && field.required ? messages.required : undefined;
  switch (field.type) {
    case "text":
      return text.length > TEXT_ANSWER_MAX ? messages.tooLong : undefined;
    case "textarea":
      return text.length > TEXTAREA_ANSWER_MAX ? messages.tooLong : undefined;
    case "number":
      return Regex.NUMBER_ANSWER.test(text) ? undefined : messages.numberInvalid;
    case "date":
      return Regex.ISO_DATE.test(text) ? undefined : messages.dateInvalid;
    case "select":
      return field.options?.includes(text) ? undefined : messages.optionInvalid;
    case "boolean":
      return text === FORM_ANSWER_TRUE || text === FORM_ANSWER_FALSE
        ? undefined
        : messages.optionInvalid;
  }
}

/** A new application, or an edit of one. Every value is text, as the inputs hold it. */
export function createApplicationFormSchema(
  messages: ApplicationEntryMessages,
  { needsCampus, fields, answersRequired }: ApplicationFormRules,
) {
  const required = z.string().trim().min(1, messages.required);
  return z.object({
    admission_campaign_id: required,
    campus_id: z.string().refine((value) => !needsCampus || value !== "", messages.required),
    class_id: required,
    applicant_name: required.max(APPLICATION_NAME_MAX, messages.tooLong),
    applicant_dob: required,
    applicant_gender: z.string(),
    guardian_name: required.max(APPLICATION_NAME_MAX, messages.tooLong),
    guardian_phone: required.max(APPLICATION_PHONE_MAX, messages.tooLong),
    guardian_email: z
      .string()
      .trim()
      .max(APPLICATION_EMAIL_MAX, messages.tooLong)
      .refine((value) => value === "" || z.email().safeParse(value).success, messages.emailInvalid),
    form_data: z.record(z.string(), z.string()).superRefine((answers, ctx) => {
      for (const field of fields) {
        const text = (answers[field.key] ?? "").trim();
        const message = answerProblem(field, text, messages, answersRequired);
        if (message) ctx.addIssue({ code: "custom", path: [field.key], message });
      }
    }),
  });
}

export type ApplicationFormValues = z.infer<ReturnType<typeof createApplicationFormSchema>>;
