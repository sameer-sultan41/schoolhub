import type { AdmissionReportFormValues, AdmissionReportQuery, ReportFormat } from "./reports-type";

// RED skeleton: the tests compile against these signatures; the implementation commit fills them.

export function toAdmissionReportQuery(
  _values: AdmissionReportFormValues,
): AdmissionReportQuery | null {
  throw new Error("Not implemented");
}

export function toAdmissionReportParams(_query: AdmissionReportQuery): Record<string, string> {
  throw new Error("Not implemented");
}

export function admissionReportRowLimit(_error: unknown): number | null {
  throw new Error("Not implemented");
}

export function admissionReportFilename(
  _query: AdmissionReportQuery,
  _format: ReportFormat,
): string {
  throw new Error("Not implemented");
}
