import { z } from "zod";

import { CERTIFICATE_DOCUMENT_LIMITS as LIMITS } from "./certificate-documents-constant";
import type { CertificateBulkTarget } from "./certificate-documents-type";

/**
 * The document forms, with the API's field names. `manual` is keyed by the part after `manual.`,
 * so an input's path (`manual.conduct`) is the name the API gives its error. A required field left
 * blank is refused by the API, not here: it names every blank at once, the student's or staff
 * member's own included.
 */
const typedValues = {
  purpose: z.string().trim().max(LIMITS.purpose),
  manual: z.record(z.string(), z.string().trim().max(LIMITS.manual)),
};

export const certificateTypedValuesSchema = z.object(typedValues);
export type CertificateTypedValues = z.infer<typeof certificateTypedValuesSchema>;

export interface CertificateDocumentFormMessages {
  required: string;
}

export function createCertificateDocumentSchema({ required }: CertificateDocumentFormMessages) {
  return z.object({
    ...typedValues,
    document_template_id: z.string().min(1, required),
    student_id: z.string(),
    staff_id: z.string(),
  });
}
export type CertificateDocumentFormValues = z.infer<
  ReturnType<typeof createCertificateDocumentSchema>
>;

interface NoteMessages {
  noteTooLong: string;
  noteRequired: string;
}

/** `:approve`: a note, optional. */
export function createCertificateApproveSchema({ noteTooLong }: NoteMessages) {
  return z.object({ note: z.string().trim().max(LIMITS.decisionNote, noteTooLong) });
}

/** `:reject`: the reason, required. */
export function createCertificateRejectSchema({ noteTooLong, noteRequired }: NoteMessages) {
  return z.object({
    reason: z.string().trim().min(1, noteRequired).max(LIMITS.decisionNote, noteTooLong),
  });
}

export function createCertificateReassignSchema({ required }: CertificateDocumentFormMessages) {
  return z.object({
    assignee_user_id: z.string().min(1, required),
    reason: z.string().trim().max(LIMITS.decisionNote),
  });
}
export type CertificateReassignFormValues = z.infer<
  ReturnType<typeof createCertificateReassignSchema>
>;

const BULK_TARGETS = [
  "section_id",
  "class_id",
  "student_ids",
  "department_id",
  "staff_ids",
] as const satisfies readonly CertificateBulkTarget[];

const person = z.object({ id: z.string(), name: z.string() });

export function createCertificateBulkSchema({ required }: CertificateDocumentFormMessages) {
  return z
    .object({
      ...typedValues,
      document_template_id: z.string().min(1, required),
      target: z.enum(BULK_TARGETS),
      section_id: z.string(),
      class_id: z.string(),
      department_id: z.string(),
      student_ids: z.array(person),
      staff_ids: z.array(person),
    })
    .superRefine((values, context) => {
      if (values[values.target].length > 0) return;
      context.addIssue({ code: "custom", path: [values.target], message: required });
    });
}
export type CertificateBulkFormValues = z.infer<ReturnType<typeof createCertificateBulkSchema>>;
