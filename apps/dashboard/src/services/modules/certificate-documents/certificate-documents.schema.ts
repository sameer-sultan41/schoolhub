import { z } from "zod";

import type { CertificateTemplateRow } from "@/services/modules/certificates/certificates-type";
import { CERTIFICATE_DOCUMENT_LIMITS as LIMITS } from "./certificate-documents-constant";
import { blankRequiredFields } from "./certificate-documents-helper";
import type { CertificateBulkTarget } from "./certificate-documents-type";

/**
 * The document forms, with the API's field names. `manual` is keyed by the part after `manual.`,
 * so an input's path (`manual.conduct`) is the name the API gives its error. A new
 * document's blanks are refused here. An edit's are refused by the API, which names every blank at
 * once, the student's or staff member's own included.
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

/** What decides which fields a new document needs. */
type DocumentTemplate = Pick<CertificateTemplateRow, "id" | "merge_fields" | "subject_type">;

const SUBJECT_INPUTS = { student: "student_id", staff: "staff_id", other: null } as const;

/** Marks every required typed field of `template` that is blank. */
function refuseBlanks(
  context: Pick<z.core.$RefinementCtx, "addIssue">,
  template: DocumentTemplate | undefined,
  values: CertificateTypedValues,
  required: string,
) {
  for (const name of blankRequiredFields(template?.merge_fields, values)) {
    context.addIssue({ code: "custom", path: name.split("."), message: required });
  }
}

/** `templates` are those on offer: the chosen one decides the person and the values needed. */
export function createCertificateDocumentSchema(
  { required }: CertificateDocumentFormMessages,
  templates: readonly DocumentTemplate[],
) {
  return z
    .object({
      ...typedValues,
      document_template_id: z.string().min(1, required),
      student_id: z.string(),
      staff_id: z.string(),
    })
    .superRefine((values, context) => {
      const template = templates.find(({ id }) => id === values.document_template_id);
      const subjectInput = template && SUBJECT_INPUTS[template.subject_type];
      if (subjectInput && !values[subjectInput]) {
        context.addIssue({ code: "custom", path: [subjectInput], message: required });
      }
      refuseBlanks(context, template, values, required);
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

/** The job would fail each person for a blank, so it is refused before the job starts. */
export function createCertificateBulkSchema(
  { required }: CertificateDocumentFormMessages,
  templates: readonly DocumentTemplate[],
) {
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
      if (values[values.target].length === 0) {
        context.addIssue({ code: "custom", path: [values.target], message: required });
      }
      const template = templates.find(({ id }) => id === values.document_template_id);
      refuseBlanks(context, template, values, required);
    });
}
export type CertificateBulkFormValues = z.infer<ReturnType<typeof createCertificateBulkSchema>>;
