import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { ReportDeliveryRecord } from "./deliveries-type";

/** The report delivery API calls (`/report-deliveries`), called as `Services.reportDeliveries.*`. */

const paths = endpoints.reporting.deliveries;

/** A 404 for anyone but its recipient. */
export async function fetchDelivery(id: string): Promise<ReportDeliveryRecord> {
  const { data } = await apiClient.get<ReportDeliveryRecord>(paths.detail(id));
  return data;
}

/** A short-lived link to the delivery's file. */
export async function fetchDeliveryDownloadUrl(id: string): Promise<string> {
  const { data } = await apiClient.post<{ download_url: string }>(paths.download(id));
  return data.download_url;
}
