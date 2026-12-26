import { ApiError } from "@schoolhub/api-client";

import type {
  CertificateVerificationOutcome,
  PublicCertificate,
  PublicCertificateStatus,
} from "./certificate-verification-type";

const STATUSES: Record<PublicCertificateStatus, true> = {
  valid: true,
  expired: true,
  revoked: true,
};

/** The code in what someone typed or pasted: the code itself, or the whole printed link. Spaces, line
 * breaks and invisible direction marks come along with a paste and are never part of a code. */
export function readVerificationCode(input: string): string {
  const text = input.replace(/[\s\p{Cf}]+/gu, "");
  return /[?&]code=([^&#]*)/.exec(text)?.[1] ?? text;
}

/** A status this page does not know is no verdict, and must never pass for "valid". */
export function certificateOutcome(certificate: PublicCertificate): CertificateVerificationOutcome {
  return certificate.status in STATUSES ? certificate.status : "unavailable";
}

/** Only a 404 means "no such certificate". Every other failure is a check that did not happen. */
export function failedCheckOutcome(error: unknown): CertificateVerificationOutcome {
  if (!(error instanceof ApiError)) return "unavailable";
  if (error.isNotFound) return "not_found";
  return error.isRateLimited ? "too_many" : "unavailable";
}
