import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import { inventoryReportTotals, toInventoryReportParams } from "./inventory-reports-helper";
import type {
  InventoryReportQuery,
  InventoryReportRun,
  ReportFormat,
} from "./inventory-reports-type";

/** The inventory reports' API calls (`/inventory/reports/{kind}`), reached through
 * `Services.inventoryReports.*`. */

const paths = endpoints.inventory.reports;

/** Runs a report inline (`inventory.report.view`). One over the row limit is a 422 that names the
 * limit (`inventoryReportRowLimit`), and is exported instead. */
export async function fetchReport(query: InventoryReportQuery): Promise<InventoryReportRun> {
  const { data, meta } = await apiClient.get<InventoryReportRun["rows"]>(paths.kind(query.kind), {
    query: toInventoryReportParams(query),
  });
  return {
    kind: query.kind,
    rows: data,
    totals: inventoryReportTotals(meta),
  } as InventoryReportRun;
}

/** Queues the same report as a file (`inventory.report.export`). A key that was used before is
 * refused with a 409. */
export async function exportReport(
  query: InventoryReportQuery,
  format: ReportFormat,
  idempotencyKey: string,
): Promise<{ jobId: string }> {
  const { data } = await apiClient.post<JobAccepted>(
    paths.export(query.kind),
    { ...toInventoryReportParams(query), format },
    { idempotencyKey },
  );
  return { jobId: data.job_id };
}

/** A short-lived link to a finished export's file; a 404 for anyone but its requester. */
export async function fetchExportDownloadUrl(jobId: string): Promise<string> {
  const { data } = await apiClient.get<{ download_url: string }>(paths.exportFile(jobId));
  return data.download_url;
}
