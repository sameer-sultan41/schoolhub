import type { ApiSchemas } from "@schoolhub/api-client";
import { fail, type MockResponse, ok } from "../envelope";
import type { MockModule } from "../router";

export type PublicCertificateRecord = ApiSchemas["PublicCertificate"];

/** 43 URL-safe characters, as the server makes them. */
export const CERTIFICATE_CODE = "k3J9xQ-7bT_mN2vL8sR4wY6zA1cD5eF0gH3iJ9kLmNo";
export const CERTIFICATE_VERIFY_PATH = "/public/certificates:verify";

export function buildPublicCertificate(
  overrides: Partial<PublicCertificateRecord> = {},
): PublicCertificateRecord {
  return {
    certificate_type: "bonafide",
    holder_name: "Ayesha Khan",
    issued_on: "2026-12-11",
    status: "valid",
    school_name: "City School",
    ...overrides,
  };
}

/** What `public/views.py` answers besides a certificate: one 404 for every code it cannot match,
 * and the throttle's 429. */
export const VERIFY_REFUSALS = {
  notFound: fail(404, "Not found."),
  throttled: fail(429, "Request was throttled. Expected available in 42 seconds."),
  broken: fail(500, "Something went wrong."),
} as const;

/**
 * `GET /public/certificates:verify?code=`: the certificates by code, and the 404 for the rest.
 * `refusal` answers every request instead, until it is cleared.
 */
export class CertificateVerificationStore {
  refusal: MockResponse | null = null;
  readonly askedCodes: string[] = [];

  constructor(readonly certificates: Record<string, PublicCertificateRecord> = {}) {}

  answer(code: string): MockResponse {
    this.askedCodes.push(code);
    if (this.refusal) return this.refusal;
    const certificate = this.certificates[code];
    return certificate ? ok(certificate) : VERIFY_REFUSALS.notFound;
  }
}

export function certificateVerificationModule(store: CertificateVerificationStore): MockModule {
  return (api) => {
    api.get(CERTIFICATE_VERIFY_PATH, ({ searchParams }) =>
      store.answer(searchParams.get("code") ?? ""),
    );
  };
}
