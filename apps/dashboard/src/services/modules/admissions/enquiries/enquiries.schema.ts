import { z } from "zod";

import {
  ENQUIRY_CLOSED_REASON_MAX,
  ENQUIRY_EMAIL_MAX,
  ENQUIRY_NAME_MAX,
  ENQUIRY_PHONE_MAX,
  ENQUIRY_SOURCES,
} from "./enquiries-constant";

/** The enquiry forms' messages, passed in translated. */
export type EnquiryFormMessages = Record<"required" | "tooLong" | "emailInvalid", string>;

export const ENQUIRY_FORM_MESSAGE_KEYS: EnquiryFormMessages = {
  required: "required",
  tooLong: "tooLong",
  emailInvalid: "emailInvalid",
};

/**
 * The quick-capture form. The phone is taken as typed (`0300 1234567`): the API stores it in
 * E.164 (`core.contacts.phones`), so only its presence and column length are checked here.
 */
export function createEnquiryCaptureSchema(messages: EnquiryFormMessages) {
  return z.object({
    enquirer_name: z
      .string()
      .trim()
      .min(1, messages.required)
      .max(ENQUIRY_NAME_MAX, messages.tooLong),
    phone: z.string().trim().min(1, messages.required).max(ENQUIRY_PHONE_MAX, messages.tooLong),
    email: z
      .string()
      .trim()
      .max(ENQUIRY_EMAIL_MAX, messages.tooLong)
      .refine((value) => value === "" || z.email().safeParse(value).success, messages.emailInvalid),
    child_name: z.string().trim().max(ENQUIRY_NAME_MAX, messages.tooLong),
    /** `""` is no class. */
    class_id: z.string(),
    source: z.enum(ENQUIRY_SOURCES),
    message: z.string().trim(),
  });
}

export const enquiryCaptureSchema = createEnquiryCaptureSchema(ENQUIRY_FORM_MESSAGE_KEYS);
export type EnquiryCaptureValues = z.infer<typeof enquiryCaptureSchema>;

/** Converting to a lead: the child's name, which the API needs only when the enquiry has none
 * (`requiresStudentName`). */
export function createConvertEnquirySchema(
  messages: EnquiryFormMessages,
  requiresStudentName: boolean,
) {
  const name = z.string().trim().max(ENQUIRY_NAME_MAX, messages.tooLong);
  return z.object({ student_name: requiresStudentName ? name.min(1, messages.required) : name });
}

export type ConvertEnquiryValues = z.infer<ReturnType<typeof createConvertEnquirySchema>>;

/** Closing an enquiry: the API needs a `closed_reason` (400 without). */
export function createCloseEnquirySchema(messages: EnquiryFormMessages) {
  return z.object({
    closed_reason: z
      .string()
      .trim()
      .min(1, messages.required)
      .max(ENQUIRY_CLOSED_REASON_MAX, messages.tooLong),
  });
}

export type CloseEnquiryValues = z.infer<ReturnType<typeof createCloseEnquirySchema>>;
