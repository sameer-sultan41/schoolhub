import type { PublicCertificate } from "../certificate-verification-type";

/** 43 URL-safe characters, as the server makes them. */
export const VERIFICATION_CODE = "k3J9xQ-7bT_mN2vL8sR4wY6zA1cD5eF0gH3iJ9kLmNo";

/** `GET /public/certificates:verify` for a certificate in force. */
export function publicCertificate(overrides: Partial<PublicCertificate> = {}): PublicCertificate {
  return {
    certificate_type: "bonafide",
    holder_name: "Ayesha Khan",
    issued_on: "2026-12-11",
    status: "valid",
    school_name: "City School",
    ...overrides,
  };
}
