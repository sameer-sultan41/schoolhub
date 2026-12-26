import type { ApiSchemas } from "@schoolhub/api-client";

/** The types of the certificate registry (`/issued-certificates`). */

/** One issued certificate; the list and the detail send the same shape. */
export type IssuedCertificate = ApiSchemas["IssuedCertificate"];
export type IssuedCertificateStatus = ApiSchemas["IssuedCertificateStatusEnum"];
export type CertificateIssueInput = ApiSchemas["CertificateIssue"];

/** A certificate and the job that makes its PDF. */
export interface CertificateWithJob {
  certificate: IssuedCertificate;
  jobId: string;
}

export interface IssuedCertificatePageQuery {
  page?: number;
  pageSize?: number;
  ordering?: string;
  search?: string;
  status?: string;
  category?: string;
  academicSessionId?: string;
  studentId?: string;
  staffId?: string;
}

/** What a certificate is worth today: "expired" is worked out, the API stores the other two. */
export type CertificateValidity = "issued" | "expired" | "revoked";
