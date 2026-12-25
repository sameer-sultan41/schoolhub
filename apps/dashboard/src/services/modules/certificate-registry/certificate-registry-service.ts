import { fetchPage, type ApiSchemas } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { CertificateBulkOutcome } from "@/services/modules/certificate-documents/certificate-documents-type";
import { toCertificateQueryParams } from "./certificate-registry-helper";
import type {
  CertificateIssueInput,
  CertificateWithJob,
  IssuedCertificate,
  IssuedCertificatePageQuery,
} from "./certificate-registry-type";

/** Issuing documents and the register of what was issued, through `Services.certificateRegistry.*`. */

const paths = endpoints.certificateRegistry;

function toCertificateWithJob({
  certificate,
  job_id: jobId,
}: ApiSchemas["CertificateRenderAccepted"]): CertificateWithJob {
  return { certificate, jobId };
}

/** Numbers an approved document: `202` and the job that makes its PDF. One key replays its first
 * answer. */
export async function issueDocument(
  documentId: string,
  input: CertificateIssueInput,
  idempotencyKey: string,
): Promise<CertificateWithJob> {
  const { data } = await apiClient.post<ApiSchemas["CertificateRenderAccepted"]>(
    paths.issue(documentId),
    input,
    { idempotencyKey },
  );
  return toCertificateWithJob(data);
}

/** Issues up to `CERTIFICATE_BULK_MAX` documents; each answers on its own, and one job makes every
 * PDF. `jobId` is null when nothing was issued. */
export async function bulkIssueDocuments(
  ids: readonly string[],
  idempotencyKey: string,
): Promise<{ results: CertificateBulkOutcome[]; jobId: string | null }> {
  const { data } = await apiClient.post<ApiSchemas["DocumentBulkIssueResult"]>(
    paths.bulkIssue,
    { ids },
    { idempotencyKey },
  );
  return { results: data.results, jobId: data.render_job_id };
}

export async function fetchCertificatePage(
  query: IssuedCertificatePageQuery,
): Promise<Page<IssuedCertificate>> {
  return fetchPage<IssuedCertificate>(apiClient, paths.list, {
    query: toCertificateQueryParams(query),
  });
}

export async function fetchCertificate(id: string): Promise<IssuedCertificate> {
  const { data } = await apiClient.get<IssuedCertificate>(paths.detail(id));
  return data;
}

/** A short-lived signed link to the PDF; `404` until it is made. */
export async function fetchCertificateDownloadUrl(id: string): Promise<string> {
  const { data } = await apiClient.get<ApiSchemas["CertificateDownload"]>(
    paths.action(id, "download"),
  );
  return data.download_url;
}

/** Makes the PDF of a certificate that has none. */
export async function renderCertificate(id: string): Promise<CertificateWithJob> {
  const { data } = await apiClient.post<ApiSchemas["CertificateRenderAccepted"]>(
    paths.action(id, "render"),
  );
  return toCertificateWithJob(data);
}

/** Another copy, with its own number and PDF. One key replays its first answer. */
export async function issueDuplicate(
  id: string,
  idempotencyKey: string,
): Promise<CertificateWithJob> {
  const { data } = await apiClient.post<ApiSchemas["CertificateRenderAccepted"]>(
    paths.action(id, "issue-duplicate"),
    undefined,
    { idempotencyKey },
  );
  return toCertificateWithJob(data);
}

/** Revokes a certificate, and its duplicates with it. One key replays its first answer. */
export async function revokeCertificate(
  id: string,
  reason: string,
  idempotencyKey: string,
): Promise<IssuedCertificate> {
  const { data } = await apiClient.post<IssuedCertificate>(
    paths.action(id, "revoke"),
    { reason },
    { idempotencyKey },
  );
  return data;
}
