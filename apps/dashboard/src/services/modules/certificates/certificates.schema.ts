import { z } from "zod";

import {
  chainProblem,
  chainStepFormSchema,
  type ChainProblem,
  type ChainRules,
} from "@/lib/approval-chain";
import { Regex } from "@/lib/regex";
import {
  CERTIFICATE_CATEGORIES,
  CERTIFICATE_HEADER_ALIGNS,
  CERTIFICATE_MANUAL_PREFIX,
  CERTIFICATE_NAME_SOURCES,
  CERTIFICATE_NO_APPROVAL_CATEGORY,
  CERTIFICATE_ORIENTATIONS,
  CERTIFICATE_PAPER_SIZES,
  CERTIFICATE_SUBJECT_TYPES,
  CERTIFICATE_TEMPLATE_LIMITS as LIMITS,
} from "./certificates-constant";
import type {
  CertificateCategory,
  CertificateHeaderAlign,
  CertificateNameSource,
  CertificateOrientation,
  CertificatePaperSize,
  CertificateSubjectType,
} from "./certificates-type";

/** The messages the template form shows, by the form's own keys. */
export interface CertificateTemplateFormMessages {
  required: string;
  code: string;
  signatoryName: string;
  chain: (problem: ChainProblem, rules: Required<ChainRules>) => string;
}

const mergeFieldSchema = z.object({
  key: z.string(),
  label: z.string().trim().max(LIMITS.label),
  required: z.boolean(),
  requester_may_fill: z.boolean(),
});

/** Whether a template about `subject` may name "their manager": only a staff member has one. */
export function chainAllowsReportsTo(subject: CertificateSubjectType): boolean {
  return subject === "staff";
}

/** Whether the template needs an approval at all; only the bonafide category may go without. */
export function templateNeedsApproval(values: {
  category: CertificateCategory;
  requires_approval: boolean;
}): boolean {
  return values.category !== CERTIFICATE_NO_APPROVAL_CATEGORY || values.requires_approval;
}

/** The template form, with the API's field names; "" stands for no signature file. */
export function createCertificateTemplateFormSchema(messages: CertificateTemplateFormMessages) {
  const signatorySchema = z
    .object({
      title: z.string().trim().min(1, messages.required).max(LIMITS.label),
      name_source: z.enum(
        CERTIFICATE_NAME_SOURCES as [CertificateNameSource, ...CertificateNameSource[]],
      ),
      name: z.string().trim().max(LIMITS.signatoryName),
      signature_file_id: z.string(),
    })
    .refine((signatory) => signatory.name_source !== "fixed" || signatory.name !== "", {
      path: ["name"],
      message: messages.signatoryName,
    });

  return z
    .object({
      name: z.string().trim().min(1, messages.required).max(LIMITS.name),
      code: z
        .string()
        .trim()
        .min(1, messages.required)
        .max(LIMITS.code)
        .regex(Regex.CERTIFICATE_CODE, messages.code),
      locale: z.string(),
      category: z.enum(CERTIFICATE_CATEGORIES as [CertificateCategory, ...CertificateCategory[]]),
      subject_type: z.enum(
        CERTIFICATE_SUBJECT_TYPES as [CertificateSubjectType, ...CertificateSubjectType[]],
      ),
      body_html: z
        .string()
        .max(LIMITS.body)
        .refine((body) => body.trim() !== "", messages.required),
      merge_fields: z.array(mergeFieldSchema),
      paper_size: z.enum(
        CERTIFICATE_PAPER_SIZES as [CertificatePaperSize, ...CertificatePaperSize[]],
      ),
      orientation: z.enum(
        CERTIFICATE_ORIENTATIONS as [CertificateOrientation, ...CertificateOrientation[]],
      ),
      header_config: z.object({
        show_logo: z.boolean(),
        show_school_name: z.boolean(),
        title: z.string().trim().max(LIMITS.headerTitle),
        subtitle: z.string().trim().max(LIMITS.headerSubtitle),
        align: z.enum(
          CERTIFICATE_HEADER_ALIGNS as [CertificateHeaderAlign, ...CertificateHeaderAlign[]],
        ),
      }),
      signatory_config: z.array(signatorySchema),
      requires_approval: z.boolean(),
      use_default_chain: z.boolean(),
      approval_chain: z.array(chainStepFormSchema),
      one_per_session: z.boolean(),
      requestable_in_portal: z.boolean(),
      serial_format: z.string().trim().max(LIMITS.serialFormat),
    })
    .superRefine((values, context) => {
      values.merge_fields.forEach((field, index) => {
        if (!field.key.startsWith(CERTIFICATE_MANUAL_PREFIX) || field.label !== "") return;
        context.addIssue({
          code: "custom",
          path: ["merge_fields", index, "label"],
          message: messages.required,
        });
      });
      if (!templateNeedsApproval(values) || values.use_default_chain) return;
      const rules = { allowReportsTo: chainAllowsReportsTo(values.subject_type) };
      const problem = chainProblem(values.approval_chain, rules);
      if (problem === null) return;
      context.addIssue({
        code: "custom",
        path: ["approval_chain"],
        message: messages.chain(problem, rules),
      });
    });
}

export type CertificateTemplateFormValues = z.infer<
  ReturnType<typeof createCertificateTemplateFormSchema>
>;
export type CertificateMergeFieldValue = CertificateTemplateFormValues["merge_fields"][number];

/** The settings form. The school's chain covers student certificates too, and a student has no
 * manager, so "their manager" is never allowed. */
export function createCertificateSettingsSchema(messages: {
  chain: (problem: ChainProblem) => string;
}) {
  return z.object({
    default_approval_chain: z.array(chainStepFormSchema).superRefine((steps, context) => {
      const problem = chainProblem(steps, { allowReportsTo: false });
      if (problem !== null) context.addIssue({ code: "custom", message: messages.chain(problem) });
    }),
    tc_requires_clear_dues: z.boolean(),
  });
}

export type CertificateSettingsFormValues = z.infer<
  ReturnType<typeof createCertificateSettingsSchema>
>;
