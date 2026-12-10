import type {
  AdmissionDocumentType,
  DocumentVerificationStatus,
} from "./application-documents-type";

/** The applicant documents' constants. Reads live under `ADMISSIONS_QUERY_MODULE`. */
export const APPLICATION_DOCUMENTS_RESOURCE = "application-documents";

/** Every document type, keyed so the compiler checks the set against the generated enum
 * (`DocumentType`, `apps/api/apps/admissions/models.py`): a campaign's required-documents
 * checklist offers exactly these. */
const DOCUMENT_TYPE_SET: Record<AdmissionDocumentType, true> = {
  birth_certificate: true,
  photo: true,
  transfer_certificate: true,
  report_card: true,
  id_document: true,
  guardian_id: true,
  other: true,
};
export const ADMISSION_DOCUMENT_TYPES = Object.keys(DOCUMENT_TYPE_SET) as AdmissionDocumentType[];

const VERIFICATION_STATUS_SET: Record<DocumentVerificationStatus, true> = {
  pending: true,
  verified: true,
  rejected: true,
};
export const DOCUMENT_VERIFICATION_STATUSES = Object.keys(
  VERIFICATION_STATUS_SET,
) as DocumentVerificationStatus[];
