import type { ApiSchemas } from "@schoolhub/api-client";

/** The five facts the public check gives about a certificate (ADR-0050). */
export type PublicCertificate = ApiSchemas["PublicCertificate"];
export type PublicCertificateStatus = ApiSchemas["PublicCertificateStatusEnum"];

/** How one check ended. The last two say nothing about the certificate. */
export type CertificateVerificationOutcome =
  PublicCertificateStatus | "not_found" | "too_many" | "unavailable";
