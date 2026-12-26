import { apiClient } from "@/lib/auth";

/** `POST`s a module's own `…:download` route and returns the short-lived link it signs. */
export async function fetchSignedDownloadUrl(path: string): Promise<string> {
  const { data } = await apiClient.post<{ download_url: string }>(path);
  return data.download_url;
}
