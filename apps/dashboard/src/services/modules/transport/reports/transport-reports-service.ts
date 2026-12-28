import type { ApiSchemas } from "@schoolhub/api-client";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import type { ReportFormat } from "@/services/shared/report-export";
import { toTransportReportParams } from "./transport-reports-helper";
import type {
  BillRidersInput,
  RidersToBill,
  TransportReportQuery,
  TransportReportRow,
  TransportReportRun,
} from "./transport-reports-type";

/** The transport reports' API calls (`/transport-reports`), reached through
 * `Services.transportReports.*`. */

/** Runs a report. Rows come back as a list; one too large to show is a `202` whose body is the job
 * building it as a CSV. */
export async function runTransportReport(query: TransportReportQuery): Promise<TransportReportRun> {
  const { data } = await apiClient.get<TransportReportRow[] | JobAccepted>(
    endpoints.transportReports.run(query.kind),
    { query: toTransportReportParams(query) },
  );
  return Array.isArray(data) ? { kind: query.kind, rows: data } : { jobId: data.job_id };
}

/** Queues the same report as a file: always `202` + a job. */
export async function exportTransportReport(
  query: TransportReportQuery,
  format: ReportFormat,
): Promise<{ jobId: string }> {
  const { data } = await apiClient.post<JobAccepted>(
    endpoints.transportReports.export(query.kind),
    { ...toTransportReportParams(query), format },
  );
  return { jobId: data.job_id };
}

/** A finished export's signed link, given only to whoever asked for the export. */
export async function fetchTransportReportDownloadUrl(jobId: string): Promise<string> {
  const { data } = await apiClient.post<ApiSchemas["AttachmentDownload"]>(
    endpoints.transportReports.download(jobId),
  );
  return data.download_url;
}

/** How many students Bill now would bill for the month, and how many it leaves out. */
export async function fetchRidersToBill(input: BillRidersInput): Promise<RidersToBill> {
  const { data } = await apiClient.get<RidersToBill>(endpoints.transportReports.billNow, {
    query: { ...input },
  });
  return data;
}

/** Queues Bill now for those students, once per `idempotencyKey`: always `202` + a job. */
export async function billRiders(
  input: BillRidersInput,
  idempotencyKey: string,
): Promise<{ jobId: string }> {
  const { data } = await apiClient.post<JobAccepted>(endpoints.transportReports.billNow, input, {
    idempotencyKey,
  });
  return { jobId: data.job_id };
}
