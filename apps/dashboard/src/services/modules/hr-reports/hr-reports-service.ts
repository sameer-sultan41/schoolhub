import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import { fetchSignedDownloadUrl } from "@/services/shared/signed-download";
import {
  toHrReportQueryParams,
  toHrReportSummaryBody,
  toLopSummaryParams,
} from "./hr-reports-helper";
import type {
  HrAnomalies,
  HrAnomaliesQuery,
  HrReportQuery,
  HrReportRow,
  HrReportRun,
  HrReportSummary,
  HrReportSummaryResult,
  LopRow,
  LopSummaryQuery,
  ReportFormat,
} from "./hr-reports-type";

/** HR reporting's API calls (`/hr-reports/{kind}`, `/lop-summary`, `/hr-anomalies`), reached
 * through `Services.hrReports.*`. */

/**
 * Runs a report. Up to `SYNCHRONOUS_ROW_LIMIT` rows come back inline as `{kind, rows}`; a larger
 * one is a `202` whose body is a job (`{jobId}`) building it as a CSV — poll it through
 * `Services.jobs`. The body's shape tells the two apart: rows are a list, a job is not.
 */
export async function runHrReport(query: HrReportQuery): Promise<HrReportRun> {
  const { data } = await apiClient.get<HrReportRow[] | JobAccepted>(
    endpoints.hrReports.run(query.kind),
    { query: toHrReportQueryParams(query) },
  );
  return Array.isArray(data) ? { kind: query.kind, rows: data } : { jobId: data.job_id };
}

/** `POST …:export` with the same filters and a `format`: always `202` + a job. */
export async function exportHrReport(
  query: HrReportQuery,
  format: ReportFormat,
): Promise<{ jobId: string }> {
  const { data } = await apiClient.post<JobAccepted>(endpoints.hrReports.export(query.kind), {
    ...toHrReportQueryParams(query),
    format,
  });
  return { jobId: data.job_id };
}

/** `POST …:summarize`: an AI-generated summary of the report (AI-HRL-03), read-only. A 403
 * `module_disabled` means the school has the feature off. */
export async function summarizeHrReport(query: HrReportQuery): Promise<HrReportSummaryResult> {
  const { data, meta } = await apiClient.post<HrReportSummary>(
    endpoints.hrReports.summarize(query.kind),
    toHrReportSummaryBody(query),
  );
  return { summary: data, budgetWarning: meta?.budget_warning === true };
}

/** `GET /lop-summary`: one row per staff member with approved unpaid leave in the range. */
export async function fetchLopSummary(query: LopSummaryQuery): Promise<LopRow[]> {
  const { data } = await apiClient.get<LopRow[]>(endpoints.lopSummary, {
    query: toLopSummaryParams(query),
  });
  return data;
}

/** `GET /hr-anomalies` (AI-HRL-01): advisory flags for HR's review. A 403 `module_disabled`
 * means the detector is off. */
export async function fetchHrAnomalies(query: HrAnomaliesQuery = {}): Promise<HrAnomalies> {
  const { data } = await apiClient.get<HrAnomalies>(endpoints.hrAnomalies, {
    query: query.campusId ? { campus: query.campusId } : undefined,
  });
  return data;
}

/** The link to a finished report job's file, for whoever ran it. */
export async function fetchExportUrl(jobId: string): Promise<string> {
  return fetchSignedDownloadUrl(endpoints.hrReports.exportDownload(jobId));
}
