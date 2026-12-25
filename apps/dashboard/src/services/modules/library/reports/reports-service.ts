import { isOffsetPagination } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import { toLibraryReportParams } from "./reports-helper";
import type {
  LibraryReportData,
  LibraryReportPageQuery,
  LibraryReportQuery,
  LibraryReportRun,
  ReportFormat,
} from "./reports-type";

/** The library report API calls (`/library-reports/<kind>`), reached through
 * `Services.libraryReports.*`. */

/** One page of a report. Its totals cover every row the filters match. */
export async function fetchReport(
  query: LibraryReportQuery,
  { page, pageSize }: LibraryReportPageQuery,
): Promise<LibraryReportRun> {
  const { data, meta } = await apiClient.get<LibraryReportData[typeof query.kind]>(
    endpoints.library.reports.kind(query.kind),
    { query: { ...toLibraryReportParams(query), page, page_size: pageSize } },
  );
  const pagination = meta?.pagination;
  return {
    kind: query.kind,
    rows: data.rows,
    totals: data.totals,
    ...(pagination && isOffsetPagination(pagination) ? { pagination } : {}),
  } as LibraryReportRun;
}

/** Queues a file of every row the same filters match, without the totals. The API writes only
 * `LIBRARY_EXPORT_FORMATS`. */
export async function exportReport(
  query: LibraryReportQuery,
  format: ReportFormat,
): Promise<{ jobId: string }> {
  const { data } = await apiClient.post<JobAccepted>(endpoints.library.reports.export(query.kind), {
    ...toLibraryReportParams(query),
    format,
  });
  return { jobId: data.job_id };
}
