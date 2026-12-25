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
  CertificateApprovalRow,
  CertificateApprovalStep,
  CertificateBulkOutcome,
  CertificateBulkTarget,
  CertificateDocument,
  CertificateDocumentPageQuery,
  CertificateDocumentRow,
  CertificateDocumentStatus,
  CertificateEligibleApprover,
} from "./modules/certificate-documents";

export type {
  CertificateValidity,
  CertificateWithJob,
  IssuedCertificate,
  IssuedCertificatePageQuery,
  IssuedCertificateStatus,
} from "./modules/certificate-registry";

export type {
  MyCertificate,
  MyCertificateOption,
  MyCertificateRequestInput,
  MyCertificateState,
} from "./modules/my-certificates";

export type {
  CertificateVerificationOutcome,
  PublicCertificate,
  PublicCertificateStatus,
} from "./modules/certificate-verification";

export type {
  CertificateReportFormValues,
  CertificateReportKind,
  CertificateReportProblem,
  CertificateReportQuery,
  CertificateReportRows,
  CertificateReportRun,
  InlineCertificateReport,
  QueuedCertificateReport,
} from "./modules/certificate-reports";
