import type { ApiSchemas } from "@schoolhub/api-client";

import type { ChainStep } from "@/lib/approval-chain";

/** The certificates module's types: the API's own shapes, and what the template form sends. */

export type CertificateTemplate = ApiSchemas["DocumentTemplate"];
/** A list row: the template without its body. */
export type CertificateTemplateRow = ApiSchemas["DocumentTemplateList"];
export type CertificateTemplateStarter = ApiSchemas["TemplateStarter"];
export type CertificateMergeField = ApiSchemas["CertificateMergeField"];
export type CertificateApproverRole = ApiSchemas["ApproverRole"];

export type CertificateCategory = ApiSchemas["CertificateCategoryEnum"];
export type CertificateSubjectType = ApiSchemas["CertificateSubjectTypeEnum"];
export type CertificateTemplateStatus = ApiSchemas["CertificateTemplateStatusEnum"];
export type CertificatePaperSize = ApiSchemas["CertificatePaperSizeEnum"];
export type CertificateOrientation = ApiSchemas["CertificateOrientationEnum"];
export type CertificateHeaderAlign = ApiSchemas["CertificateHeaderAlignEnum"];
export type CertificateNameSource = ApiSchemas["CertificateNameSourceEnum"];

export interface CertificateTemplatePageQuery {
  page?: number;
  pageSize?: number;
  ordering?: string;
  search?: string;
  status?: string;
  category?: string;
  subjectType?: string;
  code?: string;
}

/** What a draft may change: everything but the fields that name the template. */
export interface CertificateTemplateContent {
  name: string;
  body_html: string;
  merge_fields: Pick<
    ApiSchemas["TemplateMergeField"],
    "key" | "label" | "required" | "requester_may_fill"
  >[];
  paper_size: CertificatePaperSize;
  orientation: CertificateOrientation;
  header_config: ApiSchemas["TemplateHeader"];
  signatory_config: ApiSchemas["TemplateSignatory"][];
  requires_approval: boolean;
  /** `null` uses the school's default chain. */
  approval_chain: ChainStep[] | null;
  one_per_session: boolean;
  requestable_in_portal: boolean;
  serial_format: string;
}

/** What the AI is asked to word; `instructions` go to the AI provider. */
export type CertificateDraftRequest = ApiSchemas["TemplateDraftRequest"];
export type CertificateDraft = ApiSchemas["TemplateDraft"];

/** A draft, and whether the school is close to its AI usage limit. */
export interface CertificateDraftResult {
  draft: CertificateDraft;
  budgetWarning: boolean;
}

export type CertificateSettings = ApiSchemas["CertificateSettings"];
export type CertificateSettingsUpdate = ApiSchemas["PatchedCertificateSettingsUpdate"];

/** A new template: its content and the fields that are fixed once it exists. */
export interface CertificateTemplateInput extends CertificateTemplateContent {
  code: string;
  /** Blank uses the school's default language. */
  locale: string;
  category: CertificateCategory;
  subject_type: CertificateSubjectType;
}
