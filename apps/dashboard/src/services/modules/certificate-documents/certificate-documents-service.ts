import { fetchPage, type ApiSchemas } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import { toDocumentQueryParams } from "./certificate-documents-helper";
import type {
  CertificateBulkGenerateInput,
  CertificateBulkOutcome,
  CertificateDocument,
  CertificateDocumentCreateInput,
  CertificateDocumentPageQuery,
  CertificateDocumentRow,
  CertificateDocumentUpdateInput,
} from "./certificate-documents-type";

/** The prepared documents' API calls, reached through `Services.certificateDocuments.*`. */

const paths = endpoints.certificateDocuments;

export async function fetchDocumentPage(
  query: CertificateDocumentPageQuery,
): Promise<Page<CertificateDocumentRow>> {
  return fetchPage<CertificateDocumentRow>(apiClient, paths.list, {
    query: toDocumentQueryParams(query),
  });
}

export async function fetchDocument(id: string): Promise<CertificateDocument> {
  const { data } = await apiClient.get<CertificateDocument>(paths.detail(id));
  return data;
}

/** Prepares a draft from the live record. */
export async function createDocument(
  input: CertificateDocumentCreateInput,
): Promise<CertificateDocument> {
  const { data } = await apiClient.post<CertificateDocument>(paths.list, input);
  return data;
}

/** Changes a draft's typed values and reads the person's record again. */
export async function updateDocument(
  id: string,
  input: CertificateDocumentUpdateInput,
): Promise<CertificateDocument> {
  const { data } = await apiClient.patch<CertificateDocument>(paths.detail(id), input);
  return data;
}

/** The document as the PDF it would print, marked as a draft. */
export async function previewDocument(id: string): Promise<Blob> {
  return apiClient.downloadBlob(paths.action(id, "preview"));
}

export async function cancelDocument(id: string, reason: string): Promise<CertificateDocument> {
  const { data } = await apiClient.post<CertificateDocument>(paths.action(id, "cancel"), {
    reason,
  });
  return data;
}

/** Sends a draft to its first approver. A template that needs no approval approves it at once. */
export async function submitDocument(id: string): Promise<CertificateDocument> {
  const { data } = await apiClient.post<CertificateDocument>(
    paths.action(id, "submit-for-approval"),
  );
  return data;
}

/** Submits up to `CERTIFICATE_BULK_MAX` drafts; each answers on its own, in the order sent. */
export async function bulkSubmitDocuments(
  ids: readonly string[],
): Promise<CertificateBulkOutcome[]> {
  const { data } = await apiClient.post<ApiSchemas["CertificateBulkSubmitResult"]>(
    paths.bulkSubmit,
    { ids },
  );
  return data.results;
}

/** Prepares a draft for each person chosen: `202` and a job. One key replays its first answer. */
export async function bulkGenerateDocuments(
  input: CertificateBulkGenerateInput,
  idempotencyKey: string,
): Promise<{ jobId: string }> {
  const { data } = await apiClient.post<JobAccepted>(paths.bulkGenerate, input, {
    idempotencyKey,
  });
  return { jobId: data.job_id };
}
