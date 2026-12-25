import type { ApiSchemas } from "@schoolhub/api-client";

/** The types of a prepared document (`/generated-documents`): the API's own shapes, and what the
 * dashboard sends. */

/** One document in full: its printed values and its approval steps included. */
export type CertificateDocument = ApiSchemas["GeneratedDocument"];
/** A list row: a document without its printed values and its approval steps. */
export type CertificateDocumentRow = ApiSchemas["GeneratedDocumentList"];
/** A document waiting for the caller's decision, and which of its steps that is. */
export type CertificateApprovalRow = ApiSchemas["CertificateApprovalQueue"];
export type CertificateDocumentStatus = ApiSchemas["GeneratedDocumentStatusEnum"];
export type CertificateApprovalStep = ApiSchemas["CertificateApproval"];

/** Someone a document's current step may be given to. */
export type CertificateEligibleApprover = ApiSchemas["EligibleApprover"];
export type CertificateReassignInput = ApiSchemas["DocumentReassign"];
/** One document of a bulk approval, with the step the user saw. */
export type CertificateBulkApproveItem = ApiSchemas["DocumentBulkApproveItem"];

/** One document's result in a bulk action; `code` and `message` say why it was not done. */
export type CertificateBulkOutcome = ApiSchemas["DocumentBulkOutcome"];

export interface CertificateDocumentPageQuery {
  page?: number;
  pageSize?: number;
  ordering?: string;
  search?: string;
  status?: string;
  category?: string;
  subjectType?: string;
  requestedInPortal?: boolean;
}

export type CertificateDocumentCreateInput = ApiSchemas["GeneratedDocumentCreate"];
export type CertificateDocumentUpdateInput = ApiSchemas["PatchedGeneratedDocumentUpdate"];
export type CertificateBulkGenerateInput = ApiSchemas["DocumentBulkGenerate"];

/** Whom a bulk preparation is for: the body names exactly one. */
export type CertificateBulkTarget =
  "section_id" | "class_id" | "student_ids" | "department_id" | "staff_ids";

/** Someone a bulk preparation made no document for; the API sends no name. */
export interface CertificateBulkFailure {
  subjectId: string;
  message: string;
}

/** What a finished bulk preparation did. */
export interface CertificateBulkGenerateResult {
  generated: number;
  failures: CertificateBulkFailure[];
}
