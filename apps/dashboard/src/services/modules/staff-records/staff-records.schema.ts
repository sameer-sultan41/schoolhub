import { z } from "zod";

import { isWholeNumberInRange } from "@/lib/helpers";
import {
  STAFF_DOCUMENT_NOTES_MAX,
  STAFF_DOCUMENT_TYPES,
  STAFF_QUALIFICATION_FIELD_MAX,
  STAFF_QUALIFICATION_GRADE_MAX,
  STAFF_QUALIFICATION_INSTITUTION_MAX,
  STAFF_QUALIFICATION_TYPES,
  STAFF_RECORD_TITLE_MAX,
} from "./staff-records-constant";

export function createStaffDocumentSchema(messages: Record<"required" | "fileRequired", string>) {
  return z.object({
    file_id: z.string().min(1, messages.fileRequired),
    document_type: z.enum(STAFF_DOCUMENT_TYPES),
    title: z.string().trim().min(1, messages.required).max(STAFF_RECORD_TITLE_MAX),
    notes: z.string().trim().max(STAFF_DOCUMENT_NOTES_MAX),
    expires_at: z.string(),
  });
}

export type StaffDocumentFormValues = z.infer<ReturnType<typeof createStaffDocumentSchema>>;

/** `maxYear` is this year: the server refuses a later one. */
export function createStaffQualificationSchema(
  messages: Record<"required" | "yearInvalid", string>,
  maxYear: number,
) {
  return z.object({
    qualification_type: z.enum(STAFF_QUALIFICATION_TYPES),
    title: z.string().trim().min(1, messages.required).max(STAFF_RECORD_TITLE_MAX),
    institution: z.string().trim().max(STAFF_QUALIFICATION_INSTITUTION_MAX),
    field_of_study: z.string().trim().max(STAFF_QUALIFICATION_FIELD_MAX),
    year_awarded: z
      .string()
      .trim()
      .refine((value) => value === "" || isWholeNumberInRange(value, 1, maxYear), {
        message: messages.yearInvalid,
      }),
    grade: z.string().trim().max(STAFF_QUALIFICATION_GRADE_MAX),
    document_file_id: z.string(),
  });
}

export type StaffQualificationFormValues = z.infer<
  ReturnType<typeof createStaffQualificationSchema>
>;
