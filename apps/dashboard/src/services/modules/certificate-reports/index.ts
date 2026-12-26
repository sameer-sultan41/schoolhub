import {
  exportCertificateReport,
  fetchCertificateReportDownloadUrl,
  runCertificateReport,
} from "./certificate-reports-service";

export const CertificateReportsService = {
  runCertificateReport,
  exportCertificateReport,
  fetchCertificateReportDownloadUrl,
};
export type {
  CertificateReportFormValues,
  CertificateReportKind,
  CertificateReportProblem,
  CertificateReportQuery,
  CertificateReportRows,
  CertificateReportRun,
  InlineCertificateReport,
  QueuedCertificateReport,
} from "./certificate-reports-type";
