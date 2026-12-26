import type { QueryParams } from "@schoolhub/api-client";

import { copyMappedFields } from "@/lib/helpers";
import { endOfDayInZone } from "@/lib/school-day";
import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";
import {
  CERTIFICATE_IMAGE_UNAVAILABLE,
  CERTIFICATE_REGISTRY_QUERY_FIELDS,
  CERTIFICATE_RENDER_LIMIT_MS,
} from "./certificate-registry-constant";
import type {
  CertificateIssueInput,
  CertificateValidity,
  IssuedCertificate,
  IssuedCertificatePageQuery,
} from "./certificate-registry-type";
import type { CertificateIssueFormValues } from "./certificate-registry.schema";

/** The registry's pure helpers: the list query, the issue body, and how a PDF's job is read. */

export function toCertificateQueryParams(query: IssuedCertificatePageQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    CERTIFICATE_REGISTRY_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}

/** The issue body: a certificate is valid through the whole of its last day at the school. */
export function toIssueBody(
  { expires_at: lastDay }: CertificateIssueFormValues,
  timeZone: string | undefined,
): CertificateIssueInput {
  return lastDay && timeZone ? { expires_at: endOfDayInZone(lastDay, timeZone) } : {};
}

/** Revoked comes before expired, as on the public check. */
export function certificateValidity(
  { status, expires_at: expiresAt }: Pick<IssuedCertificate, "status" | "expires_at">,
  now: number = Date.now(),
): CertificateValidity {
  if (status === "revoked") return "revoked";
  return expiresAt !== null && Date.parse(expiresAt) <= now ? "expired" : "issued";
}

/** What a job's list says about one certificate, or undefined when it doesn't name it. */
function entryFor(list: unknown, certificateId: string): object | undefined {
  if (!Array.isArray(list)) return undefined;
  return list.find(
    (item: unknown): item is object =>
      typeof item === "object" &&
      item !== null &&
      "certificate_id" in item &&
      item.certificate_id === certificateId,
  );
}

/** Whether a render job that has ended left this certificate with a PDF. The job succeeds even
 * when one of its certificates fails, and names each one it didn't make. */
export function isRenderedBy(
  { status, result }: Pick<BackgroundJobRecord, "status" | "result">,
  certificateId: string,
): boolean {
  if (result === null) return status === "succeeded";
  return !entryFor(result.failures, certificateId) && !entryFor(result.remaining, certificateId);
}

/** Whether a render job left this certificate out because an image of its template can't be read.
 * Any other reason is a failure like any other, and is never printed. */
export function isImageUnavailable(
  { result }: Pick<BackgroundJobRecord, "result">,
  certificateId: string,
): boolean {
  const failure = entryFor(result?.failures, certificateId);
  return (
    failure !== undefined && "reason" in failure && failure.reason === CERTIFICATE_IMAGE_UNAVAILABLE
  );
}

/** Whether a render job that hasn't ended can no longer be running: its worker was killed, or no
 * worker took it. */
export function isRenderJobOverdue(
  {
    status,
    created_at: createdAt,
    started_at: startedAt,
  }: Pick<BackgroundJobRecord, "status" | "created_at" | "started_at">,
  now: number = Date.now(),
): boolean {
  if (status === "succeeded" || status === "failed") return false;
  return now - Date.parse(startedAt ?? createdAt) > CERTIFICATE_RENDER_LIMIT_MS;
}

/** Whether a certificate without a PDF was issued so long ago that the job which issuing started
 * has ended. Only for a certificate whose job can't be read: a known job goes by its own times. */
export function isRenderOverdue(
  { issued_at: issuedAt }: Pick<IssuedCertificate, "issued_at">,
  now: number = Date.now(),
): boolean {
  return now - Date.parse(issuedAt) > CERTIFICATE_RENDER_LIMIT_MS;
}

/** The stored PDF jobs, by document id; anything unreadable is no jobs. */
export function parseRenderJobs(stored: string | null): Record<string, string> {
  if (stored === null) return {};
  try {
    const value: unknown = JSON.parse(stored);
    if (typeof value !== "object" || value === null) return {};
    return Object.fromEntries(
      Object.entries(value).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return {};
  }
}
