import { collectNumberedPages, MAX_PAGE_SIZE, type ApiSchemas } from "@schoolhub/api-client";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type {
  MyCertificate,
  MyCertificateOption,
  MyCertificateRequestInput,
} from "./my-certificates-type";

/** A student's or guardian's own certificates, through `Services.myCertificates.*`. */

const paths = endpoints.myCertificates;

/** One student's certificates, newest first: the server's own order, which keeps pages apart. */
export async function fetchMyCertificates(studentId: string): Promise<MyCertificate[]> {
  return collectNumberedPages<MyCertificate>(apiClient, paths.list, {
    query: { student: studentId, page_size: MAX_PAGE_SIZE },
  });
}

/** What can be asked for; `404` for a student who is not the viewer's. */
export async function fetchMyCertificateOptions(studentId: string): Promise<MyCertificateOption[]> {
  return collectNumberedPages<MyCertificateOption>(apiClient, paths.options, {
    query: { student: studentId, page_size: MAX_PAGE_SIZE },
  });
}

export async function requestMyCertificate(
  input: MyCertificateRequestInput,
): Promise<MyCertificate> {
  const { data } = await apiClient.post<MyCertificate>(paths.list, input);
  return data;
}

/** Withdraws an own request; `422` once the office has sent it for approval. */
export async function cancelMyCertificate(id: string): Promise<MyCertificate> {
  const { data } = await apiClient.post<MyCertificate>(paths.action(id, "cancel"));
  return data;
}

/** A short-lived signed link to the PDF; `404` before it is stored and after a revocation. */
export async function fetchMyCertificateDownloadUrl(id: string): Promise<string> {
  const { data } = await apiClient.get<ApiSchemas["CertificateDownload"]>(
    paths.action(id, "download"),
  );
  return data.download_url;
}
