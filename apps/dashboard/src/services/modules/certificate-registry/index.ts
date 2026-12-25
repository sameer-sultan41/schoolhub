import {
  bulkIssueDocuments,
  fetchCertificate,
  fetchCertificateDownloadUrl,
  fetchCertificatePage,
  issueDocument,
  issueDuplicate,
  renderCertificate,
  revokeCertificate,
} from "./certificate-registry-service";

export const CertificateRegistryService = {
  issueDocument,
  bulkIssueDocuments,
  fetchCertificatePage,
  fetchCertificate,
  fetchCertificateDownloadUrl,
  renderCertificate,
  issueDuplicate,
  revokeCertificate,
};
export type {
  CertificateValidity,
  CertificateWithJob,
  IssuedCertificate,
  IssuedCertificatePageQuery,
  IssuedCertificateStatus,
} from "./certificate-registry-type";
