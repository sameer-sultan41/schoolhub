import { fetchPage, type ApiSchemas } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { toDecisionBody } from "@/lib/approval-queue";
import { apiClient } from "@/lib/auth";
import { postApprovalDecision } from "@/services/approval-queue";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import { toDocumentQueryParams } from "./certificate-documents-helper";
import type {
  CertificateApprovalRow,
  CertificateBulkApproveItem,
  CertificateBulkGenerateInput,
  CertificateBulkOutcome,
  CertificateDocument,
  CertificateDocumentCreateInput,
  CertificateDocumentPageQuery,
  CertificateDocumentRow,
  CertificateDocumentUpdateInput,
  CertificateEligibleApprover,
  CertificateReassignInput,
} from "./certificate-documents-type";

/** The prepared documents' API calls, reached through `Services.certificateDocuments.*`. */

const paths = endpoints.certificateDocuments;
const queuePaths = endpoints.certificateApprovals;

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

/** A page of the documents whose current step the caller can decide, under the approve key alone. */
export async function fetchWaitingDocumentPage(
  query: CertificateDocumentPageQuery,
): Promise<Page<CertificateApprovalRow>> {
  return fetchPage<CertificateApprovalRow>(apiClient, queuePaths.list, {
    query: toDocumentQueryParams(query),
  });
}

/** One of them in full; `404` once its step is no longer the caller's to decide. */
export async function fetchWaitingDocument(id: string): Promise<CertificateDocument> {
  const { data } = await apiClient.get<CertificateDocument>(queuePaths.detail(id));
  return data;
}

export async function previewWaitingDocument(id: string): Promise<Blob> {
  return apiClient.downloadBlob(queuePaths.preview(id));
}

/** Approves the step at `level`, the one the user saw: a document that has moved to another step is
 * a 409. The last step approves the document. */
export async function approveDocument(
  id: string,
  level: number,
  note: string,
): Promise<CertificateDocument> {
  const { data } = await postApprovalDecision<CertificateDocument>(
    paths.action(id, "approve"),
    "note",
    note,
    { level },
  );
  return data;
}

/** Rejects the document for good, at the step the user saw. */
export async function rejectDocument(
  id: string,
  level: number,
  reason: string,
): Promise<CertificateDocument> {
  const { data } = await postApprovalDecision<CertificateDocument>(
    paths.action(id, "reject"),
    "reason",
    reason,
    { level },
  );
  return data;
}

/** Approves the step seen on each of up to `CERTIFICATE_BULK_MAX` documents, under one note. */
export async function bulkApproveDocuments(
  items: readonly CertificateBulkApproveItem[],
  note: string,
): Promise<CertificateBulkOutcome[]> {
  const { data } = await apiClient.post<ApiSchemas["CertificateBulkApproveResult"]>(
    paths.bulkApprove,
    { items, ...toDecisionBody("note", note) },
  );
  return data.results;
}

/** Whom the current step may be given to; nobody when the document isn't waiting. */
export async function fetchEligibleApprovers(id: string): Promise<CertificateEligibleApprover[]> {
  const { data } = await apiClient.get<CertificateEligibleApprover[]>(paths.eligibleApprovers(id));
  return data;
}

/** Gives the step at `input.level`, the one the user saw, to one person. */
export async function reassignDocument(
  id: string,
  input: CertificateReassignInput,
): Promise<CertificateDocument> {
  const { data } = await apiClient.post<CertificateDocument>(paths.action(id, "reassign"), input);
  return data;
}
