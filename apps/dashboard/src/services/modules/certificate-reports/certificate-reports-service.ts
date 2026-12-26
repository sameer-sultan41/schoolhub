import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import type { ReportFormat } from "@/services/shared/report-export";
import { toCertificateReportParams } from "./certificate-reports-helper";
import type {
  CertificateReportKind,
  CertificateReportQuery,
  CertificateReportRows,
  CertificateReportRun,
  InlineCertificateReport,
  QueuedCertificateReport,
} from "./certificate-reports-type";

/** Runs a report. A small one comes back as rows; a larger one is a `202` whose body is the job
 * building it as a CSV. Rows are a list and a job is not, which tells the two apart. */
export async function runCertificateReport(
  query: CertificateReportQuery,
): Promise<CertificateReportRun> {
  const { data } = await apiClient.get<
    CertificateReportRows[CertificateReportKind][] | JobAccepted
  >(endpoints.certificateReports.run(query.kind), { query: toCertificateReportParams(query) });
  if (!Array.isArray(data)) return { jobId: data.job_id };
  // The path chose the rows, so the kind asked for is theirs.
  return { kind: query.kind, rows: data } as InlineCertificateReport;
}

/** `POST …:export` with the same filters and a `format`: always a job. */
export async function exportCertificateReport(
  query: CertificateReportQuery,
  format: ReportFormat,
): Promise<QueuedCertificateReport> {
  const { data } = await apiClient.post<JobAccepted>(
    endpoints.certificateReports.export(query.kind),
    { ...toCertificateReportParams(query), format },
  );
  return { jobId: data.job_id };
}

/** A finished report's link. The file is module-gated, so the generic file route refuses it; this
 * one serves only the person who asked for the report. */
export async function fetchCertificateReportDownloadUrl(
  kind: CertificateReportKind,
  jobId: string,
): Promise<string> {
  const { data } = await apiClient.get<{ download_url: string }>(
    endpoints.certificateReports.download(kind, jobId),
  );
  return data.download_url;
}
