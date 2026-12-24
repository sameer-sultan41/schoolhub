import { z } from "zod";

import { ADMISSION_DOCUMENT_TYPES } from "./application-documents-constant";

/** The document forms' messages, passed in translated. */
export type DocumentFormMessages = Record<"required" | "tooLong", string>;

export const DOCUMENT_FORM_MESSAGE_KEYS: DocumentFormMessages = {
  required: "required",
  tooLong: "tooLong",
};

/** `RejectDocument.reason`: the applicant is told why, so it cannot be blank. */
export function createRejectDocumentSchema(messages: DocumentFormMessages) {
  return z.object({ reason: z.string().trim().min(1, messages.required) });
}

export const rejectDocumentSchema = createRejectDocumentSchema(DOCUMENT_FORM_MESSAGE_KEYS);
export type RejectDocumentValues = z.infer<typeof rejectDocumentSchema>;

/** `AttachDocument.title` is `max_length=160`. */
export const DOCUMENT_TITLE_MAX = 160;

/** Staff upload: a type and the id of the file uploaded first (`""` until it lands). */
export function createUploadDocumentSchema(messages: DocumentFormMessages) {
  return z.object({
    document_type: z
      .string()
      .refine(
        (value) => (ADMISSION_DOCUMENT_TYPES as readonly string[]).includes(value),
        messages.required,
      ),
    title: z.string().trim().max(DOCUMENT_TITLE_MAX, messages.tooLong),
    file_id: z.string().min(1, messages.required),
  });
}

export const uploadDocumentSchema = createUploadDocumentSchema(DOCUMENT_FORM_MESSAGE_KEYS);
export type UploadDocumentValues = z.infer<typeof uploadDocumentSchema>;
