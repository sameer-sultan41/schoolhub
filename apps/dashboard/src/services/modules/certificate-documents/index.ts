import {
  bulkGenerateDocuments,
  bulkSubmitDocuments,
  cancelDocument,
  createDocument,
  fetchDocument,
  fetchDocumentPage,
  previewDocument,
  submitDocument,
  updateDocument,
} from "./certificate-documents-service";

export const CertificateDocumentsService = {
  fetchDocumentPage,
  fetchDocument,
  createDocument,
  updateDocument,
  previewDocument,
  cancelDocument,
  submitDocument,
  bulkSubmitDocuments,
  bulkGenerateDocuments,
};
export type {
  CertificateApprovalStep,
  CertificateBulkOutcome,
  CertificateBulkTarget,
  CertificateDocument,
  CertificateDocumentPageQuery,
  CertificateDocumentRow,
  CertificateDocumentStatus,
} from "./certificate-documents-type";
