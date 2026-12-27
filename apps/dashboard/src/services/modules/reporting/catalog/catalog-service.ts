import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import type { ReportFormat } from "@/services/shared/report-export";
import type { ReportConfig, ReportDefinition, ReportOption, CatalogRun } from "./catalog-type";

/** The report catalog's API calls (`/reports`), reached through `Services.reportCatalog.*`. */

const paths = endpoints.reporting;

/** Every report the caller can run. */
export async function fetchReports(): Promise<ReportDefinition[]> {
  const { data } = await apiClient.get<ReportDefinition[]>(paths.list);
  return data;
}

/** One report's filters, columns, formats and periods; a 404 for an unknown key. */
export async function fetchReport(key: string): Promise<ReportDefinition> {
  const { data } = await apiClient.get<ReportDefinition>(paths.detail(key));
  return data;
}

/** The first choices of a reference filter the caller may use, by search. */
export async function fetchFilterOptions(
  key: string,
  filter: string,
  search: string,
): Promise<ReportOption[]> {
  const { data } = await apiClient.get<ReportOption[]>(paths.filterOptions(key), {
    query: { filter, search: search === "" ? undefined : search },
  });
  return data;
}

/** One choice by its id, or `null` when the caller cannot use it. The API refuses an `id` sent
 * beside a `search`, even an empty one. */
export async function fetchFilterOption(
  key: string,
  filter: string,
  id: string,
): Promise<ReportOption | null> {
  const { data } = await apiClient.get<ReportOption[]>(paths.filterOptions(key), {
    query: { filter, id },
  });
  return data.find((option) => option.id === id) ?? null;
}

/** Runs a report: a read, sent as a POST for its body. */
export async function runReport(key: string, config: ReportConfig): Promise<CatalogRun> {
  const { data } = await apiClient.post<CatalogRun>(paths.run(key), config);
  return data;
}

/** Queues the report as a file. No file holds a comparison, so none is sent. */
export async function exportReport(
  key: string,
  { filters, period }: ReportConfig,
  format: ReportFormat,
  idempotencyKey: string,
): Promise<{ jobId: string }> {
  const { data } = await apiClient.post<JobAccepted>(
    paths.export(key),
    { filters, period, format },
    { idempotencyKey },
  );
  return { jobId: data.job_id };
}

/** A short-lived link to a finished export's file; a 404 for anyone but its requester. */
export async function fetchExportDownloadUrl(jobId: string): Promise<string> {
  const { data } = await apiClient.post<{ download_url: string }>(paths.exportDownload(jobId));
  return data.download_url;
}
