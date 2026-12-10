import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toApplicationDocumentQueryParams } from "./application-documents-helper";
import type {
  ApplicationDocumentQuery,
  ApplicationDocumentRecord,
  AttachDocumentInput,
  DocumentDownload,
  RejectDocumentInput,
} from "./application-documents-type";

/** The applicant documents API calls (`/application-documents`), reached through
 * `Services.applicationDocuments.*`. Reading takes `admissions.application.view`; attaching,
 * verifying and rejecting take `admissions.application-document.verify`. */

const paths = endpoints.admissions.applicationDocuments;

export async function fetchApplicationDocumentPage(
  query: ApplicationDocumentQuery = {},
): Promise<Page<ApplicationDocumentRecord>> {
  return fetchPage<ApplicationDocumentRecord>(apiClient, paths.list, {
    query: toApplicationDocumentQueryParams(query),
  });
}

export async function fetchApplicationDocument(id: string): Promise<ApplicationDocumentRecord> {
  const { data } = await apiClient.get<ApplicationDocumentRecord>(paths.detail(id));
  return data;
}

export async function attachApplicationDocument(
  input: AttachDocumentInput,
): Promise<ApplicationDocumentRecord> {
  const { data } = await apiClient.post<ApplicationDocumentRecord>(paths.list, input);
  return data;
}

/** A short-lived signed URL for the file. */
export async function fetchApplicationDocumentDownload(id: string): Promise<DocumentDownload> {
  const { data } = await apiClient.post<DocumentDownload>(paths.download(id));
  return data;
}

export async function verifyApplicationDocument(id: string): Promise<ApplicationDocumentRecord> {
  const { data } = await apiClient.post<ApplicationDocumentRecord>(paths.verify(id));
  return data;
}

export async function rejectApplicationDocument(
  id: string,
  input: RejectDocumentInput,
): Promise<ApplicationDocumentRecord> {
  const { data } = await apiClient.post<ApplicationDocumentRecord>(paths.reject(id), input);
  return data;
}
