import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import { toAdmissionReportParams } from "./reports-helper";
import type { AdmissionReportQuery, AdmissionReportRun, ReportFormat } from "./reports-type";

/** The admissions reports' API calls (`/reports/admissions-<kind>`), reached through
 * `Services.admissionReports.*`. */

/**
 * Runs a report inline (`GET`, `admissions.report.view`). Up to 1000 rows come back in the
 * server's order; a larger report is a 422 whose `meta.row_limit` names the ceiling
 * (`admissionReportRowLimit`), and is exported instead.
 */
export async function fetchReport(query: AdmissionReportQuery): Promise<AdmissionReportRun> {
  const { data } = await apiClient.get<AdmissionReportRun["rows"]>(
    endpoints.admissions.reports.kind(query.kind),
    { query: toAdmissionReportParams(query) },
  );
  return { kind: query.kind, rows: data } as AdmissionReportRun;
}

/**
 * `POST`s the same filters with a `format` (`admissions.report.export`): always a `202` + a job
 * whose result is the file. The key is optional: a repeated export is a second file, not a
 * second effect.
 */
export async function exportReport(
  query: AdmissionReportQuery,
  format: ReportFormat,
  idempotencyKey?: string,
): Promise<{ jobId: string }> {
  const path = endpoints.admissions.reports.kind(query.kind);
  const body = { ...toAdmissionReportParams(query), format };
  const { data } =
    idempotencyKey === undefined
      ? await apiClient.post<JobAccepted>(path, body)
      : await apiClient.post<JobAccepted>(path, body, { idempotencyKey });
  return { jobId: data.job_id };
}

/**
 * A short-lived link to a finished export's file. Only the user who started the export may
 * fetch it: anyone else gets a 404, and a job that has not succeeded a 409.
 */
export async function fetchExportDownloadUrl(jobId: string): Promise<string> {
  const { data } = await apiClient.post<{ download_url: string }>(
    endpoints.admissions.reports.exportDownload(jobId),
  );
  return data.download_url;
}
