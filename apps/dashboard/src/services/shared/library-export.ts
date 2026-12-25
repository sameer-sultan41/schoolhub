import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";

/** A short-lived link to a finished library job's file: a catalogue export, a label sheet or a
 * report. Only whoever started the job gets one: anyone else has a 404, an unfinished job a 409. */
export async function fetchLibraryExportUrl(jobId: string): Promise<string> {
  const { data } = await apiClient.post<{ download_url: string }>(
    endpoints.library.exportDownload(jobId),
  );
  return data.download_url;
}
