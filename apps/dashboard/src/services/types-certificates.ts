/**
 * The certificates module's type re-exports, behind `@/services` (re-exported by `./index`).
 * Split from `./types` so both stay under the 400-line cap.
 */

export type {
  CertificateApproverRole,
  CertificateCategory,
  CertificateDraftRequest,
  CertificateDraftResult,
  CertificateMergeField,
  CertificateSettings,
  CertificateSettingsUpdate,
  CertificateSubjectType,
  CertificateTemplate,
  CertificateTemplateContent,
  CertificateTemplateInput,
  CertificateTemplatePageQuery,
  CertificateTemplateRow,
  CertificateTemplateStarter,
  CertificateTemplateStatus,
} from "./modules/certificates";

export type {
  CertificateApprovalStep,
  CertificateBulkOutcome,
  CertificateBulkTarget,
  CertificateDocument,
  CertificateDocumentPageQuery,
  CertificateDocumentRow,
  CertificateDocumentStatus,
} from "./modules/certificate-documents";
