import type { AdmissionReportQuery, AdmissionReportRun, ReportFormat } from "./reports-type";

// RED skeleton: the tests compile against these signatures; the implementation commit fills them.

export function fetchReport(_query: AdmissionReportQuery): Promise<AdmissionReportRun> {
  return Promise.reject(new Error("Not implemented"));
}

export function exportReport(
  _query: AdmissionReportQuery,
  _format: ReportFormat,
  _idempotencyKey?: string,
): Promise<{ jobId: string }> {
  return Promise.reject(new Error("Not implemented"));
}

export function fetchExportDownloadUrl(_jobId: string): Promise<string> {
  return Promise.reject(new Error("Not implemented"));
}
